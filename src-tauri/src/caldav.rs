use reqwest::Method;
use std::collections::{BTreeMap, HashMap, HashSet};

use crate::ical::{parse_ics, serialize_items_to_ics};
use crate::models::{CalItem, Calendar, DiscoveredCaldavCalendar};

const DISCOVER_PROPFIND_XML: &str = r#"<?xml version="1.0" encoding="utf-8"?>
<d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:cs="http://calendarserver.org/ns/" xmlns:ic="http://apple.com/ns/ical/">
  <d:prop>
    <d:resourcetype/>
    <d:displayname/>
    <ic:calendar-color/>
    <cs:getctag/>
    <c:supported-calendar-component-set/>
  </d:prop>
</d:propfind>"#;

const CALENDAR_QUERY_XML: &str = r#"<?xml version="1.0" encoding="utf-8"?>
<c:calendar-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">
  <d:prop>
    <d:getetag/>
    <c:calendar-data/>
  </d:prop>
  <c:filter>
    <c:comp-filter name="VCALENDAR"/>
  </c:filter>
</c:calendar-query>"#;

pub fn resolve_nextcloud_home_url(raw_url: &str, username: &str) -> String {
    let trimmed = raw_url.trim().trim_end_matches('/');
    let lower = trimmed.to_lowercase();
    if lower.contains("/remote.php/dav/calendars/")
        || lower.contains("/dav/calendars/")
        || lower.contains("/caldav")
    {
        return format!("{trimmed}/");
    }
    format!("{trimmed}/remote.php/dav/calendars/{}/", percent_encode(username.trim()))
}

fn percent_encode(input: &str) -> String {
    let mut out = String::new();
    for b in input.bytes() {
        let is_unreserved = b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~');
        if is_unreserved {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{:02X}", b));
        }
    }
    out
}

fn resolve_href(base_url: &str, href: &str) -> String {
    if href.starts_with("http://") || href.starts_with("https://") {
        return href.to_string();
    }
    if let Some(scheme_end) = base_url.find("://") {
        let after_scheme = &base_url[scheme_end + 3..];
        let origin_end = after_scheme
            .find('/')
            .map(|i| scheme_end + 3 + i)
            .unwrap_or(base_url.len());
        let origin = &base_url[..origin_end];
        if href.starts_with('/') {
            return format!("{origin}{href}");
        }
        let base_dir = base_url.trim_end_matches('/');
        return format!("{base_dir}/{href}");
    }
    href.to_string()
}

fn url_path(full_url: &str) -> String {
    if let Some(scheme_end) = full_url.find("://") {
        let after_scheme = &full_url[scheme_end + 3..];
        if let Some(slash) = after_scheme.find('/') {
            return after_scheme[slash..].to_string();
        }
    }
    full_url.to_string()
}

fn unescape_xml(raw: &str) -> String {
    let stripped = if let Some(s) = raw.strip_prefix("<![CDATA[").and_then(|x| x.strip_suffix("]]>")) {
        s
    } else {
        raw
    };
    stripped
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&apos;", "'")
        .replace("&#13;", "\r")
        .replace("&#10;", "\n")
        .replace("&#xD;", "\r")
        .replace("&#xd;", "\r")
        .replace("&#xA;", "\n")
        .replace("&#xa;", "\n")
        .replace("&amp;", "&")
}

/// Splits XML into `<...:response>...</...:response>` blocks (namespace-prefix agnostic).
fn split_xml_blocks<'a>(xml: &'a str, local_name: &str) -> Vec<&'a str> {
    let lower = xml.to_lowercase();
    let mut blocks = Vec::new();
    let mut cursor = 0usize;
    let open_needle = format!("{local_name}");
    let close_needle = format!("{local_name}>");

    while cursor < xml.len() {
        let slice = &lower[cursor..];
        // Find `<response` or `<prefix:response`
        let Some(lt_rel) = slice.find('<') else {
            break;
        };
        let lt_pos = cursor + lt_rel;
        let after_lt = &lower[lt_pos + 1..];
        let tag_end_rel = after_lt.find('>').unwrap_or(after_lt.len());
        let tag_header = &after_lt[..tag_end_rel];
        let is_matching_open = !tag_header.starts_with('/')
            && (tag_header == open_needle
                || tag_header.starts_with(&format!("{open_needle} "))
                || tag_header.ends_with(&format!(":{open_needle}"))
                || tag_header.contains(&format!(":{open_needle} ")));

        if !is_matching_open {
            cursor = lt_pos + 1;
            continue;
        }

        // Find matching closing tag `</...response>`
        let search_from = lt_pos + 1 + tag_end_rel + 1;
        let mut close_pos = None;
        let mut scan = search_from;
        while scan < xml.len() {
            if let Some(c_rel) = lower[scan..].find("</") {
                let c_abs = scan + c_rel;
                if let Some(gt_rel) = lower[c_abs..].find('>') {
                    let close_tag = &lower[c_abs + 2..c_abs + gt_rel + 1];
                    if close_tag == close_needle || close_tag.ends_with(&format!(":{close_needle}")) {
                        close_pos = Some(c_abs + gt_rel + 1);
                        break;
                    }
                    scan = c_abs + gt_rel + 1;
                } else {
                    break;
                }
            } else {
                break;
            }
        }

        if let Some(end_pos) = close_pos {
            blocks.push(&xml[lt_pos..end_pos]);
            cursor = end_pos;
        } else {
            break;
        }
    }
    blocks
}

fn first_tag_text(xml: &str, local_name: &str) -> Option<String> {
    let blocks = split_xml_blocks(xml, local_name);
    let block = blocks.first()?;
    let open_end = block.find('>')?;
    let close_start = block.rfind("</")?;
    if close_start <= open_end {
        return None;
    }
    Some(unescape_xml(&block[open_end + 1..close_start]).trim().to_string())
}

fn contains_tag(xml: &str, local_name: &str) -> bool {
    let lower = xml.to_lowercase();
    let needle_colon = format!(":{local_name}");
    let needle_plain = format!("<{local_name}");
    for needle in [&needle_colon, &needle_plain] {
        let mut start = 0;
        while let Some(pos) = lower[start..].find(needle.as_str()) {
            let abs = start + pos + needle.len();
            if let Some(next_ch) = lower[abs..].chars().next() {
                if matches!(next_ch, ' ' | '/' | '>' | '\t' | '\n' | '\r') {
                    return true;
                }
            }
            start = abs;
        }
    }
    false
}

fn normalize_color(raw: Option<String>) -> String {
    if let Some(s) = raw {
        let t = s.trim();
        if t.starts_with('#') && t.len() >= 7 {
            let hex = &t[..7];
            if hex[1..].chars().all(|c| c.is_ascii_hexdigit()) {
                return hex.to_string();
            }
        }
    }
    "#0082c9".to_string()
}

fn parse_calendars_xml(xml: &str, base_url: &str) -> Vec<DiscoveredCaldavCalendar> {
    let mut results = Vec::new();
    for resp in split_xml_blocks(xml, "response") {
        if !contains_tag(resp, "calendar") {
            continue;
        }
        if contains_tag(resp, "schedule-inbox") || contains_tag(resp, "schedule-outbox") {
            continue;
        }
        let Some(href) = first_tag_text(resp, "href") else {
            continue;
        };
        let name = first_tag_text(resp, "displayname")
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "Nextcloud Calendar".to_string());
        let color = normalize_color(first_tag_text(resp, "calendar-color"));
        let ctag = first_tag_text(resp, "getctag");

        let mut components = Vec::new();
        let upper = resp.to_uppercase();
        for comp in ["VEVENT", "VTODO", "VJOURNAL"] {
            if upper.contains(&format!("NAME=\"{comp}\""))
                || upper.contains(&format!("NAME='{comp}'"))
            {
                components.push(comp.to_string());
            }
        }
        if components.is_empty() {
            components = vec![
                "VEVENT".to_string(),
                "VTODO".to_string(),
                "VJOURNAL".to_string(),
            ];
        }

        let mut full_url = resolve_href(base_url, &href);
        if !full_url.ends_with('/') {
            full_url.push('/');
        }
        results.push(DiscoveredCaldavCalendar {
            url: full_url,
            name,
            color,
            ctag,
            components,
        });
    }
    results
}

pub async fn discover_caldav_calendars(
    server_url: &str,
    username: &str,
    password: &str,
) -> Result<Vec<DiscoveredCaldavCalendar>, String> {
    let client = reqwest::Client::builder()
        .user_agent("Valdav/0.1 (CalDAV)")
        .build()
        .map_err(|e| e.to_string())?;

    let home_url = resolve_nextcloud_home_url(server_url, username);
    let propfind = Method::from_bytes(b"PROPFIND").map_err(|e| e.to_string())?;

    let resp = client
        .request(propfind.clone(), &home_url)
        .basic_auth(username, Some(password))
        .header("Depth", "1")
        .header("Content-Type", "application/xml; charset=utf-8")
        .body(DISCOVER_PROPFIND_XML)
        .send()
        .await
        .map_err(|e| format!("Network error connecting to CalDAV server: {e}"))?;

    let status = resp.status();
    let text = resp.text().await.map_err(|e| e.to_string())?;
    if status.as_u16() == 401 || status.as_u16() == 403 {
        return Err(format!(
            "Authentication failed (HTTP {}). Check your Nextcloud username and App Password.",
            status.as_u16()
        ));
    }
    if !status.is_success() {
        return Err(format!(
            "CalDAV discovery failed (HTTP {}): {}",
            status.as_u16(),
            text.chars().take(180).collect::<String>()
        ));
    }

    let found = parse_calendars_xml(&text, &home_url);
    if !found.is_empty() {
        return Ok(found);
    }

    // Fallback: user may have pasted a single calendar collection URL directly
    let resp0 = client
        .request(propfind, &home_url)
        .basic_auth(username, Some(password))
        .header("Depth", "0")
        .header("Content-Type", "application/xml; charset=utf-8")
        .body(DISCOVER_PROPFIND_XML)
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if resp0.status().is_success() {
        let text0 = resp0.text().await.map_err(|e| e.to_string())?;
        return Ok(parse_calendars_xml(&text0, &home_url));
    }

    Ok(Vec::new())
}

pub struct CaldavSyncOutcome {
    pub pushed_count: usize,
    pub pulled_count: usize,
    pub deleted_count: usize,
    pub synced_items: Vec<CalItem>,
    pub removed_uids: Vec<String>,
}

pub async fn sync_caldav_calendar(
    calendar: &Calendar,
    local_items: Vec<CalItem>,
) -> Result<CaldavSyncOutcome, String> {
    let raw_url = calendar
        .feed_url
        .as_deref()
        .filter(|s| !s.trim().is_empty())
        .ok_or_else(|| "CalDAV calendar is missing URL.".to_string())?;
    let username = calendar
        .caldav_username
        .as_deref()
        .filter(|s| !s.trim().is_empty())
        .ok_or_else(|| "CalDAV calendar is missing username.".to_string())?;
    let password = calendar
        .caldav_password
        .as_deref()
        .filter(|s| !s.trim().is_empty())
        .ok_or_else(|| "CalDAV calendar is missing password.".to_string())?;

    let mut collection_url = raw_url.trim().to_string();
    if !collection_url.ends_with('/') {
        collection_url.push('/');
    }

    let client = reqwest::Client::builder()
        .user_agent("Valdav/0.1 (CalDAV)")
        .build()
        .map_err(|e| e.to_string())?;

    let mut pushed_count = 0usize;
    let mut deleted_count = 0usize;
    let mut removed_uids: HashSet<String> = HashSet::new();

    // One CalDAV resource holds a whole series: the master plus any RECURRENCE-ID
    // overrides share a UID, so group local rows by UID.
    let mut groups: BTreeMap<String, Vec<CalItem>> = BTreeMap::new();
    for item in &local_items {
        groups.entry(item.uid.clone()).or_default().push(item.clone());
    }

    // 1. Push deletions (tombstones)
    for (uid, rows) in &groups {
        if !rows.iter().any(|r| r.sync_status == "deleted") {
            continue;
        }
        if let Some(reference) = rows.iter().find(|r| r.href.is_some()) {
            let url = resolve_href(&collection_url, reference.href.as_deref().unwrap_or(""));
            let mut req = client.delete(&url).basic_auth(username, Some(password));
            if let Some(ref etag) = reference.etag {
                req = req.header("If-Match", format!("\"{etag}\""));
            }
            let resp = req.send().await.map_err(|e| e.to_string())?;
            if resp.status().as_u16() == 412 {
                let _ = client
                    .delete(&url)
                    .basic_auth(username, Some(password))
                    .send()
                    .await;
            }
            deleted_count += 1;
        }
        removed_uids.insert(uid.clone());
    }

    // 2. Push local/dirty creations & updates (whole series per resource)
    let mut pushed_groups: HashMap<String, Vec<CalItem>> = HashMap::new();
    for (uid, rows) in &groups {
        if rows.iter().any(|r| r.sync_status == "deleted") {
            continue;
        }
        if !rows
            .iter()
            .any(|r| r.sync_status == "local" || r.sync_status == "dirty")
        {
            continue;
        }
        let master = rows
            .iter()
            .find(|r| r.recurrence_id.is_none())
            .unwrap_or(&rows[0]);
        if !calendar.supported_components.is_empty()
            && !calendar.supported_components.iter().any(|c| c == &master.kind)
        {
            continue;
        }

        let reference = rows.iter().find(|r| r.href.is_some()).unwrap_or(master);
        let resource_url = match reference.href {
            Some(ref h) => resolve_href(&collection_url, h),
            None => format!("{}{}.ics", collection_url, percent_encode(uid)),
        };
        let payload = serialize_items_to_ics(rows, &calendar.name);

        let mut req = client
            .put(&resource_url)
            .basic_auth(username, Some(password))
            .header("Content-Type", "text/calendar; charset=utf-8")
            .body(payload.clone());
        if let Some(ref etag) = reference.etag {
            req = req.header("If-Match", format!("\"{etag}\""));
        }

        let mut resp = req.send().await.map_err(|e| e.to_string())?;
        if resp.status().as_u16() == 412 && reference.etag.is_some() {
            resp = client
                .put(&resource_url)
                .basic_auth(username, Some(password))
                .header("Content-Type", "text/calendar; charset=utf-8")
                .body(payload)
                .send()
                .await
                .map_err(|e| e.to_string())?;
        }

        if !resp.status().is_success() {
            let st = resp.status().as_u16();
            let err_text = resp.text().await.unwrap_or_default();
            return Err(format!(
                "Failed to push \"{}\" to Nextcloud (HTTP {st}): {}",
                master.summary,
                err_text.chars().take(140).collect::<String>()
            ));
        }

        let new_etag = resp
            .headers()
            .get("etag")
            .and_then(|v| v.to_str().ok())
            .map(|s| s.trim_matches('"').to_string());

        let href = url_path(&resource_url);
        let mut updated_rows = rows.clone();
        for r in updated_rows.iter_mut() {
            r.href = Some(href.clone());
            if new_etag.is_some() {
                r.etag = new_etag.clone();
            }
            r.sync_status = "synced".to_string();
        }
        pushed_groups.insert(uid.clone(), updated_rows);
        pushed_count += 1;
    }

    // 3. Pull remote resources via REPORT calendar-query
    let report = Method::from_bytes(b"REPORT").map_err(|e| e.to_string())?;
    let report_resp = client
        .request(report, &collection_url)
        .basic_auth(username, Some(password))
        .header("Depth", "1")
        .header("Content-Type", "application/xml; charset=utf-8")
        .body(CALENDAR_QUERY_XML)
        .send()
        .await
        .map_err(|e| format!("Network error syncing Nextcloud calendar: {e}"))?;

    let status = report_resp.status();
    let report_xml = report_resp.text().await.map_err(|e| e.to_string())?;
    if status.as_u16() == 401 || status.as_u16() == 403 {
        return Err(format!(
            "Nextcloud authentication failed (HTTP {}).",
            status.as_u16()
        ));
    }
    if !status.is_success() {
        return Err(format!(
            "Nextcloud CalDAV REPORT failed (HTTP {}): {}",
            status.as_u16(),
            report_xml.chars().take(180).collect::<String>()
        ));
    }

    let mut pulled_items: Vec<CalItem> = Vec::new();
    let mut seen_remote_uids: HashSet<String> = HashSet::new();

    for block in split_xml_blocks(&report_xml, "response") {
        let Some(href) = first_tag_text(block, "href") else {
            continue;
        };
        let Some(ical_data) = first_tag_text(block, "calendar-data") else {
            continue;
        };
        let etag = first_tag_text(block, "getetag").map(|s| s.trim_matches('"').to_string());

        let parsed = parse_ics(&ical_data, &calendar.id);
        for mut item in parsed.items {
            seen_remote_uids.insert(item.uid.clone());
            item.calendar_id = calendar.id.clone();
            item.href = Some(href.clone());
            item.etag = etag.clone();
            item.sync_status = "synced".to_string();
            pulled_items.push(item);
        }
    }

    // Previously synced series missing remotely were deleted on Nextcloud
    for (uid, rows) in &groups {
        if rows.iter().all(|r| r.sync_status == "synced")
            && !seen_remote_uids.contains(uid)
            && !pushed_groups.contains_key(uid)
        {
            removed_uids.insert(uid.clone());
        }
    }

    let pulled_count = pulled_items.len();
    let mut synced_items = pulled_items;
    for (uid, rows) in pushed_groups {
        if !seen_remote_uids.contains(&uid) {
            synced_items.extend(rows);
        }
    }

    Ok(CaldavSyncOutcome {
        pushed_count,
        pulled_count,
        deleted_count,
        synced_items,
        removed_uids: removed_uids.into_iter().collect(),
    })
}
