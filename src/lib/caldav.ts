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
): Promise<{
  status: number;
  etag: string | null;
  text: string;
  contentType: string;
  location: string | null;
}> {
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
  if (useDevProxy && resp.headers.get("x-proxy-error")) {
    throw new Error(describeNetworkError(text, method, targetUrl));
  }
  const upstream = Number(resp.headers.get("x-upstream-status")) || resp.status;
  return {
    status: upstream,
    etag,
    text,
    contentType: resp.headers.get("content-type") ?? "",
    location: resp.headers.get("x-upstream-location"),
  };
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

export function describeNetworkError(detail: string, method: string, url: string): string {
  const l = detail.toLowerCase();
  let problem = "The request could not be completed.";
  let hint = "";
  if (l.includes("enotfound") || l.includes("getaddrinfo") || l.includes("dns")) {
    problem = "That server address could not be found.";
    hint = "Check the spelling of the host name, and that this machine can reach it.";
  } else if (l.includes("econnrefused") || l.includes("ehostunreach") || l.includes("enetunreach")) {
    problem = "Could not connect to the server.";
    hint = "The server may be down, the port may be wrong, or a firewall/VPN is blocking it.";
  } else if (l.includes("timeout") || l.includes("etimedout")) {
    problem = "The server did not respond in time.";
    hint = "Check the address and your connection.";
  } else if (l.includes("cert") || l.includes("ssl") || l.includes("tls")) {
    problem = "A secure (TLS/SSL) connection could not be established.";
    hint = "The certificate may be self-signed, expired, or for a different hostname.";
  } else if (l.includes("invalid url")) {
    problem = "That is not a valid URL.";
    hint = "Start with https:// and double-check the address.";
  }
  return `${problem}${hint ? `\nWhat to check: ${hint}` : ""}\nRequest: ${method} ${url}\nTechnical detail: ${detail}`;
}

export function describeHttpError(
  status: number,
  method: string,
  url: string,
  body = ""
): string {
  const table: Record<number, [string, string]> = {
    401: [
      "The server rejected the username or password (HTTP 401).",
      "Use your Nextcloud login name and an App Password (Settings → Security → Devices & sessions). Your normal password will not work when two-factor login is enabled.",
    ],
    403: [
      "Access was forbidden (HTTP 403).",
      "The account may be locked by brute-force protection (wait a few minutes), the app password may be revoked, or CalDAV may be blocked by the server or a reverse proxy.",
    ],
    404: [
      "Nothing exists at that address (HTTP 404).",
      "Check the URL. For Nextcloud use the base address (https://cloud.example.com). The username in the path must be your Nextcloud user ID, which can differ from an email login.",
    ],
    405: [
      "The server does not accept CalDAV requests at this address (HTTP 405).",
      "This URL is probably an ordinary web page. Try the base Nextcloud address.",
    ],
    429: ["Too many requests (HTTP 429).", "Wait a minute and try again."],
  };
  const [problem, hint] =
    table[status] ??
    (status >= 500
      ? [`The server reported an internal error (HTTP ${status}).`, "This is a problem on the server side. Check its logs or try again later."]
      : [`Unexpected response from the server (HTTP ${status}).`, ""]);
  const snippet = body.replace(/\s+/g, " ").trim().slice(0, 200);
  return `${problem}${hint ? `\nWhat to check: ${hint}` : ""}\nRequest: ${method} ${url} → HTTP ${status}${
    snippet && status >= 400 ? `\nServer said: ${snippet}` : ""
  }`;
}

/** Sends a DAV request following redirects manually (same host only). */
async function caldavRequestFollow(
  url: string,
  method: string,
  username: string,
  password: string,
  headers: Record<string, string>,
  body?: string
) {
  let current = url;
  for (let i = 0; i < 6; i++) {
    const res = await caldavRequest(current, method, username, password, headers, body);
    if (res.status >= 300 && res.status < 400 && res.location) {
      const next = new URL(res.location, current).toString();
      if (new URL(next).hostname !== new URL(current).hostname) {
        throw new Error(
          `The server redirected to a different host (${new URL(next).hostname}).\nWhat to check: credentials are not sent to another server. If that is the right server, enter this address instead: ${next}\nRequest: ${method} ${current} → HTTP ${res.status}`
        );
      }
      current = next;
      continue;
    }
    return { ...res, finalUrl: current };
  }
  throw new Error(
    `The server redirected more than 5 times.\nWhat to check: the address keeps redirecting; check http:// versus https://.\nRequest: ${method} ${url}`
  );
}

export async function discoverCaldavCalendarsBrowser(
  serverUrl: string,
  username: string,
  password: string
): Promise<DiscoveredCaldavCalendar[]> {
  if (!/^https?:\/\//i.test(serverUrl.trim())) {
    throw new Error(
      "The server address must start with https:// (or http://).\nWhat to check: enter something like https://cloud.example.com"
    );
  }
  const homeUrl = resolveNextcloudCalendarHomeUrl(serverUrl, username);
  const hdr = (depth: string) => ({
    Depth: depth,
    "Content-Type": "application/xml; charset=utf-8",
  });

  const res = await caldavRequestFollow(homeUrl, "PROPFIND", username, password, hdr("1"), DISCOVER_PROPFIND_XML);
  if (res.status < 200 || res.status >= 300) {
    throw new Error(describeHttpError(res.status, "PROPFIND", res.finalUrl, res.text));
  }
  if (/text\/html/i.test(res.contentType) || /^\s*<(!doctype html|html)/i.test(res.text)) {
    throw new Error(
      `The server answered with a web page instead of CalDAV data.\nWhat to check: the address is probably not the CalDAV endpoint, or a login/proxy page is intercepting the request. Try the base Nextcloud address.\nRequest: PROPFIND ${res.finalUrl} → HTTP ${res.status}`
    );
  }

  const found = parseMultistatusCalendars(res.text, res.finalUrl);
  if (found.length > 0) return found;

  // Fallback: user may have pasted a single calendar collection URL
  const single = await caldavRequestFollow(res.finalUrl, "PROPFIND", username, password, hdr("0"), DISCOVER_PROPFIND_XML);
  if (single.status >= 200 && single.status < 300) {
    const f0 = parseMultistatusCalendars(single.text, single.finalUrl);
    if (f0.length > 0) return f0;
  }

  const n = splitResponses(res.text).length;
  const detail =
    n === 0
      ? `The reply was not CalDAV XML. Start of reply: ${res.text.replace(/\s+/g, " ").trim().slice(0, 200)}`
      : `The server listed ${n} resources there, but none of them are calendars.`;
  throw new Error(
    `Connected and signed in, but no calendars were found.\nWhat to check: ${detail} Make sure the address points at your Nextcloud server (or your calendar home / a single calendar) and that this account has at least one calendar.\nRequest: PROPFIND ${res.finalUrl} → HTTP ${res.status}`
  );
}

export interface BrowserCaldavSyncOutcome {
  pushedCount: number;
  pulledCount: number;
  deletedCount: number;
  syncedItems: CalItem[];
  removedUids: string[];
  deletedPending: string[];
  skippedCount: number;
  skippedKinds: ComponentKind[];
}

export interface PendingDelete {
  calendar_id: string;
  href: string;
  etag: string | null;
}

/** Renames a calendar on the server (PROPPATCH DAV:displayname). */
export async function renameCaldavBrowser(calendar: Calendar, name: string): Promise<void> {
  if (!calendar.feed_url || !calendar.caldav_username || !calendar.caldav_password) {
    throw new Error("CalDAV calendar is missing URL, username, or password.");
  }
  const url = calendar.feed_url.endsWith("/") ? calendar.feed_url : `${calendar.feed_url}/`;
  const esc = name.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const res = await caldavRequestFollow(
    url,
    "PROPPATCH",
    calendar.caldav_username,
    calendar.caldav_password,
    { Depth: "0", "Content-Type": "application/xml; charset=utf-8" },
    `<?xml version="1.0" encoding="utf-8"?><d:propertyupdate xmlns:d="DAV:"><d:set><d:prop><d:displayname>${esc}</d:displayname></d:prop></d:set></d:propertyupdate>`
  );
  if (res.status < 200 || res.status >= 300) {
    throw new Error(describeHttpError(res.status, "PROPPATCH", res.finalUrl, res.text));
  }
  if (/HTTP\/1\.1 [45]\d\d/.test(res.text)) {
    throw new Error(
      `The server refused to rename this calendar.\nWhat to check: you may not have permission to change it (for example a calendar shared read-only).\nRequest: PROPPATCH ${res.finalUrl} → HTTP ${res.status}`
    );
  }
}

export async function syncCaldavCalendarBrowser(
  calendar: Calendar,
  allItemsForCalendar: CalItem[],
  pendingDeletes: PendingDelete[] = []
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

  // 0. Delete server copies of items that were moved to another calendar.
  //    Runs first so a move back to this calendar re-creates the resource.
  const deletedPending: string[] = [];
  for (const p of pendingDeletes) {
    const url = resolveHref(collectionUrl, p.href);
    const h: Record<string, string> = {};
    if (p.etag) h["If-Match"] = `"${p.etag}"`;
    let res = await caldavRequest(url, "DELETE", username, password, h);
    if (res.status === 412) res = await caldavRequest(url, "DELETE", username, password);
    if ((res.status >= 200 && res.status < 300) || res.status === 404 || res.status === 410) {
      deletedPending.push(p.href);
    } else {
      throw new Error(
        `Could not remove the old server copy of a moved item.\n${describeHttpError(res.status, "DELETE", url, res.text)}`
      );
    }
  }

  let skippedCount = 0;
  const skippedKinds: ComponentKind[] = [];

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
      skippedCount++;
      if (!skippedKinds.includes(master.kind)) skippedKinds.push(master.kind);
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
        `Could not upload "${master.summary}" to the server.\n${describeHttpError(res.status, "PUT", resourceUrl, res.text)}`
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
  if (reportRes.status < 200 || reportRes.status >= 300) {
    throw new Error(describeHttpError(reportRes.status, "REPORT", collectionUrl, reportRes.text));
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
    deletedPending,
    skippedCount,
    skippedKinds,
  };
}
