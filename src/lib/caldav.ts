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
  const removedUids: string[] = [];

  // 1. Push deletions (tombstones)
  for (const item of allItemsForCalendar) {
    if (item.sync_status !== "deleted") continue;
    if (item.href) {
      const url = resolveHref(collectionUrl, item.href);
      const delHeaders: Record<string, string> = {};
      if (item.etag) delHeaders["If-Match"] = `"${item.etag}"`;
      const res = await caldavRequest(url, "DELETE", username, password, delHeaders);
      if (res.status === 412 && item.etag) {
        // Retry without If-Match if ETag drifted
        await caldavRequest(url, "DELETE", username, password);
      }
      deletedCount++;
    }
    removedUids.push(item.uid);
  }

  // 2. Push local/dirty creations & edits
  const pushedByUid = new Map<string, CalItem>();
  for (const item of allItemsForCalendar) {
    if (item.sync_status !== "local" && item.sync_status !== "dirty") continue;

    // Respect calendar's supported component set if server restricts (e.g. Tasks vs Events)
    if (
      calendar.supported_components.length > 0 &&
      !calendar.supported_components.includes(item.kind)
    ) {
      continue;
    }

    const resourceUrl = item.href
      ? resolveHref(collectionUrl, item.href)
      : `${collectionUrl}${encodeURIComponent(item.uid)}.ics`;

    const icsPayload = serializeItemsToIcs([item], calendar.name);
    const putHeaders: Record<string, string> = {
      "Content-Type": "text/calendar; charset=utf-8",
    };
    if (item.etag) putHeaders["If-Match"] = `"${item.etag}"`;

    let res = await caldavRequest(
      resourceUrl,
      "PUT",
      username,
      password,
      putHeaders,
      icsPayload
    );

    if (res.status === 412 && item.etag) {
      // Retry overwrite if ETag changed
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
        `Failed to push "${item.summary}" to Nextcloud (HTTP ${res.status}): ${res.text.slice(0, 140)}`
      );
    }

    pushedCount++;
    pushedByUid.set(item.uid, {
      ...item,
      href: new URL(resourceUrl).pathname,
      etag: res.etag ?? item.etag,
      sync_status: "synced",
    });
  }

  // 3. Pull remote state via REPORT calendar-query
  const reportRes = await caldavRequest(
    collectionUrl,
    "REPORT",
    username,
    password,
    {
      Depth: "1",
      "Content-Type": "application/xml; charset=utf-8",
    },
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

  const remoteResources = parseMultistatusResources(reportRes.text, collectionUrl);
  const pulledItems: CalItem[] = [];
  const seenRemoteUids = new Set<string>();

  for (const r of remoteResources) {
    const parsed = parseIcs(r.ical, calendar.id);
    for (const item of parsed.items) {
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

  // Any previously synced item that is no longer on the server was deleted remotely
  for (const item of allItemsForCalendar) {
    if (
      item.sync_status === "synced" &&
      !seenRemoteUids.has(item.uid) &&
      !pushedByUid.has(item.uid)
    ) {
      removedUids.push(item.uid);
    }
  }

  // Merge pushed items that server might not have returned yet
  const finalByUid = new Map<string, CalItem>();
  for (const p of pulledItems) finalByUid.set(p.uid, p);
  for (const [uid, pushed] of pushedByUid) {
    if (!finalByUid.has(uid)) finalByUid.set(uid, pushed);
  }

  return {
    pushedCount,
    pulledCount: pulledItems.length,
    deletedCount,
    syncedItems: Array.from(finalByUid.values()),
    removedUids,
  };
}
