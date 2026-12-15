use chrono::{DateTime, Duration, NaiveDate, NaiveDateTime, Utc};
use std::collections::HashMap;
use uuid::Uuid;

use crate::models::CalItem;

pub struct ParsedIcs {
    pub calendar_name: Option<String>,
    pub items: Vec<CalItem>,
}

struct IcalProp {
    name: String,
    params: HashMap<String, String>,
    value: String,
}

fn unfold_lines(input: &str) -> Vec<String> {
    let normalized = input.replace("\r\n", "\n").replace('\r', "\n");
    let mut out: Vec<String> = Vec::new();
    for line in normalized.split('\n') {
        if (line.starts_with(' ') || line.starts_with('\t')) && !out.is_empty() {
            if let Some(last) = out.last_mut() {
                last.push_str(&line[1..]);
            }
        } else if !line.trim().is_empty() {
            out.push(line.to_string());
        }
    }
    out
}

fn unescape_text(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    let mut chars = value.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\\' {
            match chars.next() {
                Some('n') | Some('N') => out.push('\n'),
                Some(',') => out.push(','),
                Some(';') => out.push(';'),
                Some('\\') => out.push('\\'),
                Some(other) => {
                    out.push('\\');
                    out.push(other);
                }
                None => out.push('\\'),
            }
        } else {
            out.push(c);
        }
    }
    out
}

fn escape_text(value: &str) -> String {
    value
        .replace('\\', "\\\\")
        .replace("\r\n", "\n")
        .replace('\r', "\n")
        .replace('\n', "\\n")
        .replace(';', "\\;")
        .replace(',', "\\,")
}

fn fold_line(line: &str) -> String {
    if line.len() <= 75 {
        return line.to_string();
    }
    let mut out = String::new();
    let mut col = 0usize;
    let mut first = true;
    for ch in line.chars() {
        let limit = if first { 75 } else { 74 };
        let ch_len = ch.len_utf8();
        if col + ch_len > limit {
            out.push_str("\r\n ");
            col = 0;
            first = false;
        }
        out.push(ch);
        col += ch_len;
    }
    out
}

fn parse_property(line: &str) -> Option<IcalProp> {
    let mut in_quotes = false;
    let mut colon_idx: Option<usize> = None;
    for (idx, ch) in line.char_indices() {
        if ch == '"' {
            in_quotes = !in_quotes;
        } else if ch == ':' && !in_quotes {
            colon_idx = Some(idx);
            break;
        }
    }
    let idx = colon_idx?;
    let left = &line[..idx];
    let value = line[idx + 1..].to_string();

    let mut parts = left.split(';');
    let name = parts.next()?.trim().to_uppercase();
    let mut params = HashMap::new();
    for part in parts {
        if let Some(eq) = part.find('=') {
            let k = part[..eq].trim().to_uppercase();
            let v = part[eq + 1..].trim().trim_matches('"').to_string();
            params.insert(k, v);
        }
    }

    Some(IcalProp {
        name,
        params,
        value,
    })
}

fn tz_to_utc_iso(naive: NaiveDateTime, tzid: &str) -> Option<String> {
    use chrono::TimeZone;
    let tz: chrono_tz::Tz = tzid.parse().ok()?;
    let local = tz.from_local_datetime(&naive).earliest()?;
    Some(
        local
            .with_timezone(&Utc)
            .format("%Y-%m-%dT%H:%M:%SZ")
            .to_string(),
    )
}

fn parse_ical_date(prop: &IcalProp) -> Option<(String, bool)> {
    let v = prop.value.trim();
    let is_date_param = prop
        .params
        .get("VALUE")
        .map(|s| s.eq_ignore_ascii_case("DATE"))
        .unwrap_or(false);

    if (v.len() == 8 && v.chars().all(|c| c.is_ascii_digit())) || (is_date_param && v.len() >= 8) {
        let y = &v[0..4];
        let m = &v[4..6];
        let d = &v[6..8];
        return Some((format!("{y}-{m}-{d}"), true));
    }

    if v.len() >= 15 && v.as_bytes().get(8) == Some(&b'T') {
        let y = &v[0..4];
        let m = &v[4..6];
        let d = &v[6..8];
        let hh = &v[9..11];
        let mm = &v[11..13];
        let ss = &v[13..15];
        let is_utc = v.ends_with('Z') || v.ends_with('z');
        if is_utc {
            return Some((format!("{y}-{m}-{d}T{hh}:{mm}:{ss}Z"), false));
        } else {
            if let Some(tzid) = prop.params.get("TZID") {
                if let Ok(naive) = NaiveDateTime::parse_from_str(&v[0..15], "%Y%m%dT%H%M%S") {
                    if let Some(utc) = tz_to_utc_iso(naive, tzid) {
                        return Some((utc, false));
                    }
                }
            }
            // Floating time (or unknown TZID): treat as local wall time
            return Some((format!("{y}-{m}-{d}T{hh}:{mm}:{ss}"), false));
        }
    }
    None
}

fn parse_duration_secs(dur: &str) -> Option<i64> {
    let s = dur.trim().to_uppercase();
    let (sign, rest) = if let Some(r) = s.strip_prefix('-') {
        (-1i64, r)
    } else if let Some(r) = s.strip_prefix('+') {
        (1i64, r)
    } else {
        (1i64, s.as_str())
    };
    let rest = rest.strip_prefix('P')?;
    let mut in_time = false;
    let mut num_buf = String::new();
    let mut total: i64 = 0;

    for ch in rest.chars() {
        if ch == 'T' {
            in_time = true;
            continue;
        }
        if ch.is_ascii_digit() {
            num_buf.push(ch);
            continue;
        }
        let n: i64 = num_buf.parse().ok()?;
        num_buf.clear();
        match (in_time, ch) {
            (false, 'W') => total += n * 7 * 86400,
            (false, 'D') => total += n * 86400,
            (true, 'H') => total += n * 3600,
            (true, 'M') => total += n * 60,
            (true, 'S') => total += n,
            _ => return None,
        }
    }
    Some(sign * total)
}

fn add_duration_to_iso(start_iso: &str, all_day: bool, secs: i64) -> Option<String> {
    if all_day {
        let d = NaiveDate::parse_from_str(start_iso, "%Y-%m-%d").ok()?;
        let days = secs / 86400;
        let end = d + Duration::days(days.max(1));
        return Some(end.format("%Y-%m-%d").to_string());
    }
    if let Ok(dt) = DateTime::parse_from_rfc3339(start_iso) {
        let end = dt.with_timezone(&Utc) + Duration::seconds(secs);
        return Some(end.to_rfc3339());
    }
    if let Ok(ndt) = NaiveDateTime::parse_from_str(start_iso, "%Y-%m-%dT%H:%M:%S") {
        let end = ndt + Duration::seconds(secs);
        return Some(end.format("%Y-%m-%dT%H:%M:%S").to_string());
    }
    None
}

fn format_ical_datetime_utc(iso: &str) -> String {
    if let Ok(dt) = DateTime::parse_from_rfc3339(iso) {
        return dt.with_timezone(&Utc).format("%Y%m%dT%H%M%SZ").to_string();
    }
    if let Ok(ndt) = NaiveDateTime::parse_from_str(iso, "%Y-%m-%dT%H:%M:%S") {
        return ndt.format("%Y%m%dT%H%M%S").to_string();
    }
    Utc::now().format("%Y%m%dT%H%M%SZ").to_string()
}

fn format_ical_date_only(iso: &str) -> String {
    let trimmed = iso.trim();
    if trimmed.len() >= 10 {
        return trimmed[0..10].replace('-', "");
    }
    Utc::now().format("%Y%m%d").to_string()
}

pub fn parse_ics(ics_text: &str, calendar_id: &str) -> ParsedIcs {
    let lines = unfold_lines(ics_text);
    let mut calendar_name: Option<String> = None;
    let mut items: Vec<CalItem> = Vec::new();

    let mut current_kind: Option<String> = None;
    let mut current_props: Vec<IcalProp> = Vec::new();
    let mut current_raw: Vec<String> = Vec::new();
    let mut nested_depth: usize = 0;

    for line in lines {
        let upper = line.to_uppercase();
        if current_kind.is_none() {
            if upper == "BEGIN:VEVENT" {
                current_kind = Some("VEVENT".to_string());
                current_props.clear();
                current_raw = vec![line];
                nested_depth = 0;
                continue;
            }
            if upper == "BEGIN:VTODO" {
                current_kind = Some("VTODO".to_string());
                current_props.clear();
                current_raw = vec![line];
                nested_depth = 0;
                continue;
            }
            if upper == "BEGIN:VJOURNAL" {
                current_kind = Some("VJOURNAL".to_string());
                current_props.clear();
                current_raw = vec![line];
                nested_depth = 0;
                continue;
            }
            if let Some(prop) = parse_property(&line) {
                if prop.name == "X-WR-CALNAME" && calendar_name.is_none() {
                    calendar_name = Some(unescape_text(prop.value.trim()));
                }
            }
            continue;
        }

        current_raw.push(line.clone());

        if upper.starts_with("BEGIN:") {
            nested_depth += 1;
            continue;
        }

        if let Some(ref kind) = current_kind {
            if upper == format!("END:{kind}") && nested_depth == 0 {
                let item = build_item(kind, &current_props, &current_raw, calendar_id);
                items.push(item);
                current_kind = None;
                current_props.clear();
                current_raw.clear();
                continue;
            }
        }

        if upper.starts_with("END:") && nested_depth > 0 {
            nested_depth -= 1;
            continue;
        }

        if nested_depth == 0 {
            if let Some(prop) = parse_property(&line) {
                current_props.push(prop);
            }
        }
    }

    ParsedIcs {
        calendar_name,
        items,
    }
}

fn build_item(
    kind: &str,
    props: &[IcalProp],
    raw_lines: &[String],
    calendar_id: &str,
) -> CalItem {
    let find = |name: &str| props.iter().find(|p| p.name == name);

    let uid = find("UID")
        .map(|p| p.value.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| format!("{}-{}@valdav.local", kind.to_lowercase(), Uuid::new_v4()));

    let summary = find("SUMMARY")
        .map(|p| unescape_text(&p.value))
        .unwrap_or_default();
    let description = find("DESCRIPTION")
        .map(|p| unescape_text(&p.value))
        .unwrap_or_default();
    let location = find("LOCATION")
        .map(|p| unescape_text(&p.value))
        .filter(|s| !s.is_empty());

    let dtstart_parsed = find("DTSTART").and_then(parse_ical_date);
    let mut dtend_parsed = find("DTEND").and_then(parse_ical_date);
    let due_parsed = find("DUE").and_then(parse_ical_date);
    let completed_parsed = find("COMPLETED").and_then(parse_ical_date);

    let all_day = dtstart_parsed
        .as_ref()
        .map(|d| d.1)
        .or_else(|| due_parsed.as_ref().map(|d| d.1))
        .unwrap_or(false);

    if dtend_parsed.is_none() && kind == "VEVENT" {
        if let (Some((ref start_iso, is_ad)), Some(dur_prop)) = (&dtstart_parsed, find("DURATION")) {
            if let Some(secs) = parse_duration_secs(&dur_prop.value) {
                if let Some(end_iso) = add_duration_to_iso(start_iso, *is_ad, secs) {
                    dtend_parsed = Some((end_iso, *is_ad));
                }
            }
        }
    }

    let status = find("STATUS")
        .map(|p| p.value.trim().to_uppercase())
        .filter(|s| !s.is_empty())
        .or_else(|| {
            Some(match kind {
                "VTODO" => "NEEDS-ACTION".to_string(),
                "VEVENT" => "CONFIRMED".to_string(),
                _ => "DRAFT".to_string(),
            })
        });

    let priority = find("PRIORITY")
        .and_then(|p| p.value.trim().parse::<i32>().ok())
        .unwrap_or(0);

    let mut percent_complete = find("PERCENT-COMPLETE")
        .and_then(|p| p.value.trim().parse::<i32>().ok())
        .unwrap_or(0);
    if status.as_deref() == Some("COMPLETED") {
        percent_complete = 100;
    }

    let rrule = find("RRULE")
        .map(|p| p.value.trim().to_string())
        .filter(|s| !s.is_empty());

    let mut exdates: Vec<String> = Vec::new();
    for ep in props.iter().filter(|p| p.name == "EXDATE") {
        for part in ep.value.split(',') {
            let single = IcalProp {
                name: ep.name.clone(),
                params: ep.params.clone(),
                value: part.trim().to_string(),
            };
            if let Some((iso, _)) = parse_ical_date(&single) {
                exdates.push(iso);
            }
        }
    }
    let recurrence_id = find("RECURRENCE-ID")
        .and_then(parse_ical_date)
        .map(|d| d.0);

    let mut categories: Vec<String> = Vec::new();
    for cp in props.iter().filter(|p| p.name == "CATEGORIES") {
        for part in cp.value.split(',') {
            let trimmed = unescape_text(part.trim());
            if !trimmed.is_empty() && !categories.contains(&trimmed) {
                categories.push(trimmed);
            }
        }
    }

    let daily_flag = find("X-VALDAV-DAILY")
        .map(|p| p.value.trim().eq_ignore_ascii_case("TRUE"))
        .unwrap_or(false);

    let journal_date = if kind == "VJOURNAL" {
        dtstart_parsed
            .as_ref()
            .map(|(iso, _)| iso.chars().take(10).collect())
            .or_else(|| Some(Utc::now().format("%Y-%m-%d").to_string()))
    } else {
        None
    };

    let now_iso = Utc::now().to_rfc3339();
    let created_at = find("CREATED")
        .and_then(parse_ical_date)
        .map(|d| d.0)
        .unwrap_or_else(|| now_iso.clone());
    let updated_at = find("LAST-MODIFIED")
        .or_else(|| find("DTSTAMP"))
        .and_then(parse_ical_date)
        .map(|d| d.0)
        .unwrap_or_else(|| now_iso.clone());

    let raw_ical = format!(
        "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Valdav//Valdav App//EN\r\n{}\r\nEND:VCALENDAR",
        raw_lines.join("\r\n")
    );

    let resolved_summary = if summary.is_empty() {
        if kind == "VJOURNAL" {
            journal_date.clone().unwrap_or_else(|| "Untitled Note".to_string())
        } else {
            "(No title)".to_string()
        }
    } else {
        summary
    };

    CalItem {
        uid: uid.clone(),
        calendar_id: calendar_id.to_string(),
        kind: kind.to_string(),
        summary: resolved_summary,
        description,
        location,
        dtstart: dtstart_parsed.map(|d| d.0),
        dtend: dtend_parsed.map(|d| d.0),
        due: due_parsed.map(|d| d.0),
        all_day,
        status,
        priority,
        percent_complete,
        completed_at: completed_parsed.map(|d| d.0),
        categories,
        rrule,
        recurrence_id,
        exdates,
        is_daily_default: kind == "VJOURNAL" && (daily_flag || uid.starts_with("daily-")),
        journal_date,
        raw_ical: Some(raw_ical),
        etag: None,
        href: None,
        sync_status: "local".to_string(),
        created_at,
        updated_at,
    }
}

pub fn serialize_component(item: &CalItem) -> String {
    let mut lines: Vec<String> = Vec::new();
    lines.push(format!("BEGIN:{}", item.kind));
    lines.push(format!("UID:{}", item.uid));
    lines.push(format!(
        "DTSTAMP:{}",
        format_ical_datetime_utc(&item.updated_at)
    ));
    if !item.created_at.is_empty() {
        lines.push(format!(
            "CREATED:{}",
            format_ical_datetime_utc(&item.created_at)
        ));
    }
    if !item.updated_at.is_empty() {
        lines.push(format!(
            "LAST-MODIFIED:{}",
            format_ical_datetime_utc(&item.updated_at)
        ));
    }
    if !item.summary.is_empty() {
        lines.push(format!("SUMMARY:{}", escape_text(&item.summary)));
    }
    if !item.description.is_empty() {
        lines.push(format!("DESCRIPTION:{}", escape_text(&item.description)));
    }
    if let Some(ref loc) = item.location {
        if !loc.is_empty() {
            lines.push(format!("LOCATION:{}", escape_text(loc)));
        }
    }
    if let Some(ref dtstart) = item.dtstart {
        if item.all_day || item.kind == "VJOURNAL" {
            lines.push(format!("DTSTART;VALUE=DATE:{}", format_ical_date_only(dtstart)));
        } else {
            lines.push(format!("DTSTART:{}", format_ical_datetime_utc(dtstart)));
        }
    } else if item.kind == "VJOURNAL" {
        if let Some(ref jd) = item.journal_date {
            lines.push(format!("DTSTART;VALUE=DATE:{}", format_ical_date_only(jd)));
        }
    }
    if item.kind == "VEVENT" {
        if let Some(ref dtend) = item.dtend {
            if item.all_day {
                lines.push(format!("DTEND;VALUE=DATE:{}", format_ical_date_only(dtend)));
            } else {
                lines.push(format!("DTEND:{}", format_ical_datetime_utc(dtend)));
            }
        }
    }
    if item.kind == "VTODO" {
        if let Some(ref due) = item.due {
            if due.len() == 10 {
                lines.push(format!("DUE;VALUE=DATE:{}", format_ical_date_only(due)));
            } else {
                lines.push(format!("DUE:{}", format_ical_datetime_utc(due)));
            }
        }
    }
    if let Some(ref status) = item.status {
        lines.push(format!("STATUS:{status}"));
    }
    if item.priority > 0 {
        lines.push(format!("PRIORITY:{}", item.priority));
    }
    if item.kind == "VTODO" {
        lines.push(format!("PERCENT-COMPLETE:{}", item.percent_complete));
        if let Some(ref completed) = item.completed_at {
            lines.push(format!("COMPLETED:{}", format_ical_datetime_utc(completed)));
        }
    }
    if !item.categories.is_empty() {
        let joined: Vec<String> = item.categories.iter().map(|c| escape_text(c)).collect();
        lines.push(format!("CATEGORIES:{}", joined.join(",")));
    }
    if let Some(ref rid) = item.recurrence_id {
        if rid.len() == 10 {
            lines.push(format!("RECURRENCE-ID;VALUE=DATE:{}", format_ical_date_only(rid)));
        } else {
            lines.push(format!("RECURRENCE-ID:{}", format_ical_datetime_utc(rid)));
        }
    }
    if !item.exdates.is_empty() {
        let timed: Vec<String> = item
            .exdates
            .iter()
            .filter(|x| x.len() != 10)
            .map(|x| format_ical_datetime_utc(x))
            .collect();
        let days: Vec<String> = item
            .exdates
            .iter()
            .filter(|x| x.len() == 10)
            .map(|x| format_ical_date_only(x))
            .collect();
        if !timed.is_empty() {
            lines.push(format!("EXDATE:{}", timed.join(",")));
        }
        if !days.is_empty() {
            lines.push(format!("EXDATE;VALUE=DATE:{}", days.join(",")));
        }
    }
    if let Some(ref rrule) = item.rrule {
        let cleaned = rrule.trim().trim_start_matches("RRULE:");
        if !cleaned.is_empty() {
            lines.push(format!("RRULE:{cleaned}"));
        }
    }
    if item.kind == "VJOURNAL" && item.is_daily_default {
        lines.push("X-VALDAV-DAILY:TRUE".to_string());
    }
    lines.push(format!("END:{}", item.kind));

    lines
        .into_iter()
        .map(|l| fold_line(&l))
        .collect::<Vec<_>>()
        .join("\r\n")
}

pub fn serialize_items_to_ics(items: &[CalItem], cal_name: &str) -> String {
    let mut parts: Vec<String> = vec![
        "BEGIN:VCALENDAR".to_string(),
        "VERSION:2.0".to_string(),
        "PRODID:-//Valdav//Local-First Calendar & Journal//EN".to_string(),
        "CALSCALE:GREGORIAN".to_string(),
        format!("X-WR-CALNAME:{}", escape_text(cal_name)),
    ];
    for item in items {
        parts.push(serialize_component(item));
    }
    parts.push("END:VCALENDAR".to_string());
    parts.push(String::new());
    parts.join("\r\n")
}
