import type {
  CalItem,
  Calendar,
  ComponentKind,
  DiscoveredCaldavCalendar,
} from "../types";
import { parseIcs, serializeItemsToIcs } from "./ical";

function basicAuthHeader(username: string, password: string): string {
  // UTF-8 safe base64 encoding
  const bytes = new TextEncoder().encode(`${username}:${password}`);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return `Basic ${btoa(bin)}`;
}

function unescapeXml(str: string): string {
  return str
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#13;/g, "\r")
    .replace(/&#10;/g, "\n")
    .replace(/&#x0*d;/gi, "\r")
    .replace(/&#x0*a;/gi, "\n")
    .replace(/&amp;/g, "&");
}

function firstTagText(xml: string, localName: string): string | null {
  const re = new RegExp(
    `<(?:[a-zA-Z0-9_-]+:)?${localName}\\b[^>]*>([\\s\\S]*?)</(?:[a-zA-Z0-9_-]+:)?${localName}>`,
    "i"
  );
  const m = xml.match(re);
  return m ? unescapeXml(m[1]).trim() : null;
}

function splitResponses(xml: string): string[] {
  const matches = xml.match(
    /<(?:[a-zA-Z0-9_-]+:)?response\b[^>]*>[\s\S]*?<\/(?:[a-zA-Z0-9_-]+:)?response>/gi
  );
  return matches ?? [];
}

function resolveHref(baseUrl: string, href: string): string {
  try {
    return new URL(href, baseUrl).toString();
  } catch {
    return href;
  }
}

function normalizeColor(raw: string | null): string {
  if (!raw) return "#0082c9"; // Nextcloud blue default
  const m = raw.trim().match(/^#([0-9a-fA-F]{6})/);
  return m ? `#${m[1]}` : "#0082c9";
}

/**
 * Resolves a Nextcloud base URL (e.g. `https://cloud.example.com`) or a CalDAV
 * calendar-home URL into the user's calendar home URL.
 */
export function resolveNextcloudCalendarHomeUrl(
  rawUrl: string,
  username: string
): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, "");
  if (/\/remote\.php\/dav\/calendars\//i.test(trimmed)) {
    return `${trimmed}/`;
  }
  if (/\/dav\/calendars\//i.test(trimmed) || /\/caldav/i.test(trimmed)) {
    return `${trimmed}/`;
  }
  // Standard Nextcloud root URL
  return `${trimmed}/remote.php/dav/calendars/${encodeURIComponent(username.trim())}/`;
}

export function parseMultistatusCalendars(
  xml: string,
  baseUrl: string
): DiscoveredCaldavCalendar[] {
  const results: DiscoveredCaldavCalendar[] = [];
  for (const resp of splitResponses(xml)) {
    // Must be a calendar resource (<cal:calendar/> or <calendar/> inside resourcetype)
    const isCalendar = /<(?:[a-zA-Z0-9_-]+:)?calendar(?:\s|\/|>)/i.test(resp);
    if (!isCalendar) continue;
    // Skip inbox/outbox scheduling collections
    if (/<(?:[a-zA-Z0-9_-]+:)?schedule-(?:inbox|outbox)\b/i.test(resp)) continue;

    const href = firstTagText(resp, "href");
    if (!href) continue;

    const displayName = firstTagText(resp, "displayname") || "Nextcloud Calendar";
    const color = normalizeColor(firstTagText(resp, "calendar-color"));
    const ctag = firstTagText(resp, "getctag");

    const components: ComponentKind[] = [];
    const compMatches = resp.matchAll(
      /<(?:[a-zA-Z0-9_-]+:)?comp\b[^>]*name=["'](VEVENT|VTODO|VJOURNAL)["']/gi
    );
    for (const cm of compMatches) {
      const k = cm[1].toUpperCase() as ComponentKind;
      if (!components.includes(k)) components.push(k);
    }

    const fullUrl = resolveHref(baseUrl, href);
    results.push({
      url: fullUrl.endsWith("/") ? fullUrl : `${fullUrl}/`,
      name: displayName,
      color,
      ctag,
      components:
        components.length > 0 ? components : ["VEVENT", "VTODO", "VJOURNAL"],
    });
  }
  return results;
}

export interface RemoteCaldavResource {
  href: string;
  url: string;
  etag: string | null;
  ical: string;
}

export function parseMultistatusResources(
  xml: string,
  collectionUrl: string
): RemoteCaldavResource[] {
  const out: RemoteCaldavResource[] = [];
  for (const resp of splitResponses(xml)) {
    const href = firstTagText(resp, "href");
    const ical = firstTagText(resp, "calendar-data");
    if (!href || !ical) continue;
    const etag = firstTagText(resp, "getetag")?.replace(/^"|"$/g, "") ?? null;
    out.push({
      href,
      url: resolveHref(collectionUrl, href),
      etag,
      ical,
    });
  }
  return out;
}

async function caldavRequest(
  targetUrl: string,
  method: string,
  username: string,
  password: string,
  headers: Record<string, string> = {},
  body?: string
): Promise<{ status: number; etag: string | null; text: string }> {
  const auth = basicAuthHeader(username, password);
  const useDevProxy = import.meta.env.DEV;

  const reqHeaders: Record<string, string> = {
    Authorization: auth,
    ...headers,
  };

  let resp: Response;
  if (useDevProxy) {
    resp = await fetch("/__dev_caldav_proxy", {
      method: "POST",
      headers: {
        ...reqHeaders,
        "X-Caldav-Target": targetUrl,
        "X-Caldav-Method": method,
      },
      body: body ?? "",
    });
  } else {
    resp = await fetch(targetUrl, {
      method,
      headers: reqHeaders,
      body,
    });
  }

  const text = await resp.text();
  const etag = resp.headers.get("etag")?.replace(/^"|"$/g, "") ?? null;
  return { status: resp.status, etag, text };
}

const DISCOVER_PROPFIND_XML = `<?xml version="1.0" encoding="utf-8"?>
<d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:cs="http://calendarserver.org/ns/" xmlns:ic="http://apple.com/ns/ical/">
  <d:prop>
    <d:resourcetype/>
    <d:displayname/>
    <ic:calendar-color/>
    <cs:getctag/>
    <c:supported-calendar-component-set/>
  </d:prop>
</d:propfind>`;

const CALENDAR_QUERY_XML = `<?xml version="1.0" encoding="utf-8"?>
<c:calendar-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">
  <d:prop>
    <d:getetag/>
    <c:calendar-data/>
  </d:prop>
  <c:filter>
    <c:comp-filter name="VCALENDAR"/>
  </c:filter>
</c:calendar-query>`;

export async function discoverCaldavCalendarsBrowser(
  serverUrl: string,
  username: string,
  password: string
): Promise<DiscoveredCaldavCalendar[]> {
  const homeUrl = resolveNextcloudCalendarHomeUrl(serverUrl, username);
  const res = await caldavRequest(
    homeUrl,
    "PROPFIND",
    username,
    password,
    {
      Depth: "1",
      "Content-Type": "application/xml; charset=utf-8",
    },
    DISCOVER_PROPFIND_XML
  );

  if (res.status === 401 || res.status === 403) {
    throw new Error(
      `Authentication failed (HTTP ${res.status}). Check your Nextcloud username and App Password.`
    );
  }
  if (res.status < 200 || res.status >= 300) {
    throw new Error(
      `CalDAV discovery failed (HTTP ${res.status}): ${res.text.slice(0, 180)}`
    );
  }

  const found = parseMultistatusCalendars(res.text, homeUrl);
  if (found.length === 0) {
    // Fallback: user may have pasted a direct single calendar collection URL
    const selfRes = await caldavRequest(
      homeUrl,
      "PROPFIND",
      username,
      password,
      {
        Depth: "0",
        "Content-Type": "application/xml; charset=utf-8",
      },
      DISCOVER_PROPFIND_XML
    );
    if (selfRes.status >= 200 && selfRes.status < 300) {
      return parseMultistatusCalendars(selfRes.text, homeUrl);
    }
  }
  return found;
}

export interface BrowserCaldavSyncOutcome {
  pushedCount: number;
  pulledCount: number;
  deletedCount: number;
  syncedItems: CalItem[];
  removedUids: string[];
}

export async function syncCaldavCalendarBrowser(
  calendar: Calendar,
  allItemsForCalendar: CalItem[]
): Promise<BrowserCaldavSyncOutcome> {
  if (!calendar.feed_url || !calendar.caldav_username || !calendar.caldav_password) {
    throw new Error("CalDAV calendar is missing URL, username, or password.");
  }

  const collectionUrl = calendar.feed_url.endsWith("/")
    ? calendar.feed_url
    : `${calendar.feed_url}/`;
  const username = calendar.caldav_username;
  const password = calendar.caldav_password;

  let pushedCount = 0;
  let deletedCount = 0;
  const removedUids = new Set<string>();

  // One CalDAV resource holds a whole series: the master plus any
  // RECURRENCE-ID overrides share a UID, so group by UID.
  const groups = new Map<string, CalItem[]>();
  for (const item of allItemsForCalendar) {
    const g = groups.get(item.uid) ?? [];
    g.push(item);
    groups.set(item.uid, g);
  }

  // 1. Push deletions (tombstones)
  for (const [uid, rows] of groups) {
    if (!rows.some((r) => r.sync_status === "deleted")) continue;
    const ref = rows.find((r) => r.href);
    if (ref?.href) {
      const url = resolveHref(collectionUrl, ref.href);
      const delHeaders: Record<string, string> = {};
      if (ref.etag) delHeaders["If-Match"] = `"${ref.etag}"`;
      const res = await caldavRequest(url, "DELETE", username, password, delHeaders);
      if (res.status === 412 && ref.etag) {
        await caldavRequest(url, "DELETE", username, password);
      }
      deletedCount++;
    }
    removedUids.add(uid);
  }

  // 2. Push local/dirty creations & edits (whole series per resource)
  const pushedByUid = new Map<string, CalItem[]>();
  for (const [uid, rows] of groups) {
    if (rows.some((r) => r.sync_status === "deleted")) continue;
    if (!rows.some((r) => r.sync_status === "local" || r.sync_status === "dirty")) continue;

    const master = rows.find((r) => !r.recurrence_id) ?? rows[0];
    if (
      calendar.supported_components.length > 0 &&
      !calendar.supported_components.includes(master.kind)
    ) {
      continue;
    }

    const ref = rows.find((r) => r.href) ?? master;
    const resourceUrl = ref.href
      ? resolveHref(collectionUrl, ref.href)
      : `${collectionUrl}${encodeURIComponent(uid)}.ics`;

    const icsPayload = serializeItemsToIcs(rows, calendar.name);
    const putHeaders: Record<string, string> = {
      "Content-Type": "text/calendar; charset=utf-8",
    };
    if (ref.etag) putHeaders["If-Match"] = `"${ref.etag}"`;

    let res = await caldavRequest(resourceUrl, "PUT", username, password, putHeaders, icsPayload);
    if (res.status === 412 && ref.etag) {
      res = await caldavRequest(
        resourceUrl,
        "PUT",
        username,
        password,
        { "Content-Type": "text/calendar; charset=utf-8" },
        icsPayload
      );
    }
    if (res.status < 200 || res.status >= 300) {
      throw new Error(
        `Failed to push "${master.summary}" to Nextcloud (HTTP ${res.status}): ${res.text.slice(0, 140)}`
      );
    }

    pushedCount++;
    const href = new URL(resourceUrl).pathname;
    pushedByUid.set(
      uid,
      rows.map((r) => ({ ...r, href, etag: res.etag ?? ref.etag, sync_status: "synced" as const }))
    );
  }

  // 3. Pull remote state via REPORT calendar-query
  const reportRes = await caldavRequest(
    collectionUrl,
    "REPORT",
    username,
    password,
    { Depth: "1", "Content-Type": "application/xml; charset=utf-8" },
    CALENDAR_QUERY_XML
  );
  if (reportRes.status === 401 || reportRes.status === 403) {
    throw new Error(
      `Nextcloud authentication failed (HTTP ${reportRes.status}). Check your credentials.`
    );
  }
  if (reportRes.status < 200 || reportRes.status >= 300) {
    throw new Error(
      `Nextcloud CalDAV REPORT failed (HTTP ${reportRes.status}): ${reportRes.text.slice(0, 180)}`
    );
  }

  const pulledItems: CalItem[] = [];
  const seenRemoteUids = new Set<string>();
  for (const r of parseMultistatusResources(reportRes.text, collectionUrl)) {
    for (const item of parseIcs(r.ical, calendar.id).items) {
      seenRemoteUids.add(item.uid);
      pulledItems.push({
        ...item,
        calendar_id: calendar.id,
        href: r.href,
        etag: r.etag,
        sync_status: "synced",
      });
    }
  }

  // Previously synced series that vanished from the server were deleted remotely
  for (const [uid, rows] of groups) {
    if (
      rows.every((r) => r.sync_status === "synced") &&
      !seenRemoteUids.has(uid) &&
      !pushedByUid.has(uid)
    ) {
      removedUids.add(uid);
    }
  }

  const syncedItems = [...pulledItems];
  for (const [uid, rows] of pushedByUid) {
    if (!seenRemoteUids.has(uid)) syncedItems.push(...rows);
  }

  return {
    pushedCount,
    pulledCount: pulledItems.length,
    deletedCount,
    syncedItems,
    removedUids: Array.from(removedUids),
  };
}
