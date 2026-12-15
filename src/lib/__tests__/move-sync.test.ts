import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CalItem, Calendar, ComponentKind } from "../../types";

// ---- minimal browser environment -------------------------------------------
const store = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
});

// ---- fake CalDAV server (reached through the dev proxy path) -----------------
interface Res { ics: string; etag: string }
let server: Map<string, Res>;
let log: string[];
let onReport: (() => void) | null;

function ics(uid: string, kind: ComponentKind, summary: string) {
  return `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:${kind}\r\nUID:${uid}\r\nSUMMARY:${summary}\r\nDTSTART:20261214T090000Z\r\nEND:${kind}\r\nEND:VCALENDAR`;
}

vi.stubGlobal(
  "fetch",
  vi.fn(async (_url: string, init: RequestInit) => {
    const h = init.headers as Record<string, string>;
    const method = h["X-Caldav-Method"];
    const target = new URL(h["X-Caldav-Target"]);
    log.push(`${method} ${target.pathname}`);
    const href = target.pathname;
    if (method === "DELETE") {
      server.delete(href);
      return new Response(null, { status: 204 });
    }
    if (method === "PUT") {
      const etag = `e${server.size + 1}`;
      server.set(href, { ics: String(init.body), etag });
      return new Response("", { status: 201, headers: { etag: `"${etag}"` } });
    }
    if (method === "PROPPATCH") {
      return new Response('<d:multistatus xmlns:d="DAV:"><d:response><d:propstat><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response></d:multistatus>', { status: 207 });
    }
    if (method === "REPORT") {
      onReport?.();
      const body = [...server.entries()]
        .filter(([p]) => p.startsWith(target.pathname))
        .map(
          ([p, r]) =>
            `<d:response><d:href>${p}</d:href><d:propstat><d:prop><d:getetag>"${r.etag}"</d:getetag><c:calendar-data>${r.ics}</c:calendar-data></d:prop></d:propstat></d:response>`
        )
        .join("");
      return new Response(
        `<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">${body}</d:multistatus>`,
        { status: 207 }
      );
    }
    return new Response("", { status: 404 });
  })
);

const { storage } = await import("../storage");

function cal(id: string, components: ComponentKind[]): Calendar {
  const now = new Date().toISOString();
  return {
    id, name: id, color: "#000", source_type: "caldav",
    feed_url: `https://nc.example.com/dav/${id}/`, caldav_username: "u", caldav_password: "p",
    supported_components: components, read_only: false, enabled: true,
    ctag: null, sync_token: null, last_synced_at: null, last_error: null,
    created_at: now, updated_at: now,
  };
}

function item(uid: string, calendar_id: string, kind: ComponentKind, over: Partial<CalItem> = {}): CalItem {
  return {
    uid, calendar_id, kind, summary: uid, description: "", location: null,
    dtstart: "2026-12-14", dtend: null, due: null, all_day: true, status: "CONFIRMED",
    priority: 0, percent_complete: 0, completed_at: null, categories: [], rrule: null,
    is_daily_default: false, journal_date: kind === "VJOURNAL" ? "2026-12-14" : null,
    raw_ical: null, etag: null, href: null, sync_status: "local",
    created_at: "2026-12-14T00:00:00.000Z", updated_at: "2026-12-14T00:00:00.000Z",
    ...over,
  };
}

const allItems = async () => storage.listItems();

beforeEach(async () => {
  store.clear();
  server = new Map();
  log = [];
  onReport = null;
  await storage.upsertCalendar(cal("A", ["VEVENT", "VTODO", "VJOURNAL"]));
  await storage.upsertCalendar(cal("B", ["VEVENT", "VTODO", "VJOURNAL"]));
});

describe("moving items between calendars", () => {
  it("moves a local item to a server calendar and uploads it on sync", async () => {
    await storage.upsertItem(item("n1", "local-personal", "VJOURNAL"));
    await storage.moveItem("n1", "A");
    const r = await storage.syncCaldav("A");
    expect(r.pushed_count).toBe(1);
    expect(log).toContain("PUT /dav/A/n1.ics");
    const moved = (await allItems()).find((i) => i.uid === "n1")!;
    expect(moved.calendar_id).toBe("A");
    expect(moved.sync_status).toBe("synced");
    expect(moved.href).toBeTruthy();
  });

  it("deletes the old server copy when moving a synced item elsewhere", async () => {
    await storage.upsertItem(item("t1", "A", "VTODO"));
    await storage.syncCaldav("A");
    expect(server.size).toBe(1);

    log = [];
    await storage.moveItem("t1", "B");
    await storage.syncCaldav("A"); // processes the queued DELETE
    expect(log.some((l) => l.startsWith("DELETE /dav/A/"))).toBe(true);
    expect(server.size).toBe(0);

    await storage.syncCaldav("B");
    expect(server.size).toBe(1);
    const it = (await allItems()).find((i) => i.uid === "t1")!;
    expect(it.calendar_id).toBe("B");
    expect(it.sync_status).toBe("synced");
  });

  it("deletes before re-creating when an item is moved back", async () => {
    await storage.upsertItem(item("t2", "A", "VTODO"));
    await storage.syncCaldav("A");
    await storage.moveItem("t2", "B");
    await storage.moveItem("t2", "A");
    log = [];
    await storage.syncCaldav("A");
    const del = log.findIndex((l) => l.startsWith("DELETE"));
    const put = log.findIndex((l) => l.startsWith("PUT"));
    expect(del).toBeGreaterThanOrEqual(0);
    expect(put).toBeGreaterThan(del);
    expect(server.size).toBe(1);
  });

  it("refuses unsupported or read-only targets with a clear message", async () => {
    await storage.upsertCalendar(cal("EV", ["VEVENT"]));
    await storage.upsertItem(item("n2", "local-personal", "VJOURNAL"));
    await expect(storage.moveItem("n2", "EV")).rejects.toThrow(/does not accept VJOURNAL/);
    await storage.upsertCalendar({ ...cal("RO", ["VJOURNAL"]), read_only: true });
    await expect(storage.moveItem("n2", "RO")).rejects.toThrow(/read-only/);
  });
});

describe("sync safety", () => {
  it("reports items the server calendar does not accept instead of skipping silently", async () => {
    await storage.upsertCalendar(cal("EV", ["VEVENT"]));
    await storage.upsertItem(item("j1", "EV", "VJOURNAL"));
    const r = await storage.syncCaldav("EV");
    expect(r.skipped_count).toBe(1);
    expect(r.skipped_kinds).toEqual(["VJOURNAL"]);
    const c = (await storage.listCalendars()).find((x) => x.id === "EV")!;
    expect(c.last_error).toMatch(/^Not uploaded/);
    // the item is kept locally, not lost
    expect((await allItems()).some((i) => i.uid === "j1")).toBe(true);
  });

  it("keeps an edit made while the sync was in flight", async () => {
    server.set("/dav/A/e1.ics", { ics: ics("e1", "VEVENT", "Old"), etag: "e1" });
    await storage.syncCaldav("A"); // pull e1

    // user edits while the next sync is waiting on the server
    onReport = () => {
      const items = JSON.parse(store.get("valdav:v1:items")!) as CalItem[];
      store.set(
        "valdav:v1:items",
        JSON.stringify(
          items.map((i) =>
            i.uid === "e1"
              ? { ...i, summary: "Edited locally", sync_status: "dirty", updated_at: new Date(Date.now() + 5000).toISOString() }
              : i
          )
        )
      );
    };
    await storage.syncCaldav("A");
    const e1 = (await allItems()).find((i) => i.uid === "e1")!;
    expect(e1.summary).toBe("Edited locally");
    expect(e1.sync_status).toBe("dirty"); // still pending upload, not overwritten by the server copy
  });

  it("does not lose items in other calendars edited during a sync", async () => {
    await storage.upsertItem(item("other", "B", "VTODO"));
    onReport = () => {
      const items = JSON.parse(store.get("valdav:v1:items")!) as CalItem[];
      items.push(item("late", "B", "VTODO"));
      store.set("valdav:v1:items", JSON.stringify(items));
    };
    await storage.syncCaldav("A");
    const uids = (await allItems()).map((i) => i.uid);
    expect(uids).toContain("other");
    expect(uids).toContain("late");
  });
});

describe("renaming", () => {
  it("renames on the server with PROPPATCH", async () => {
    await storage.renameCaldavCalendar("A", "Work & Home");
    expect(log).toContain("PROPPATCH /dav/A/");
  });
});
