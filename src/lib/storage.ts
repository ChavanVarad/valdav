import { invoke } from "@tauri-apps/api/core";
import type {
  CalItem,
  CaldavSyncResult,
  Calendar,
  DiscoveredCaldavCalendar,
  EventCheck,
  EventCheckState,
  SyncFeedResult,
} from "../types";
import { DEFAULT_CALENDAR_ID, eventCheckKey } from "./dates";
import { errorText } from "./errors";
import { parseIcs, serializeItemToComponent, serializeItemsToIcs } from "./ical";
import {
  discoverCaldavCalendarsBrowser,
  renameCaldavBrowser,
  syncCaldavCalendarBrowser,
  type PendingDelete,
} from "./caldav";

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export interface StorageBackend {
  listCalendars(): Promise<Calendar[]>;
  upsertCalendar(cal: Calendar): Promise<Calendar>;
  deleteCalendar(calendarId: string): Promise<void>;
  listItems(): Promise<CalItem[]>;
  upsertItem(item: CalItem): Promise<CalItem>;
  deleteItem(uid: string): Promise<void>;
  listEventChecks(): Promise<EventCheck[]>;
  setEventCheck(
    eventUid: string,
    occurrenceKey: string,
    state: EventCheckState
  ): Promise<EventCheck>;
  clearEventCheck(eventUid: string, occurrenceKey: string): Promise<void>;
  syncIcsFeed(calendarId: string): Promise<SyncFeedResult>;
  discoverCaldav(
    serverUrl: string,
    username: string,
    password: string
  ): Promise<DiscoveredCaldavCalendar[]>;
  syncCaldav(calendarId: string): Promise<CaldavSyncResult>;
  moveItem(uid: string, targetCalendarId: string): Promise<void>;
  renameCaldavCalendar(calendarId: string, name: string): Promise<void>;
  importIcs(icsText: string, calendarId?: string): Promise<number>;
  exportIcs(calendarId?: string): Promise<string>;
}

// =========================================================================
// Tauri v2 Rust + SQLite Backend
// =========================================================================
class TauriStorageBackend implements StorageBackend {
  listCalendars(): Promise<Calendar[]> {
    return invoke<Calendar[]>("list_calendars");
  }

  upsertCalendar(cal: Calendar): Promise<Calendar> {
    return invoke<Calendar>("upsert_calendar", { calendar: cal });
  }

  deleteCalendar(calendarId: string): Promise<void> {
    return invoke<void>("delete_calendar", { calendarId });
  }

  listItems(): Promise<CalItem[]> {
    return invoke<CalItem[]>("list_items");
  }

  upsertItem(item: CalItem): Promise<CalItem> {
    return invoke<CalItem>("upsert_item", { item });
  }

  deleteItem(uid: string): Promise<void> {
    return invoke<void>("delete_item", { uid });
  }

  listEventChecks(): Promise<EventCheck[]> {
    return invoke<EventCheck[]>("list_event_checks");
  }

  setEventCheck(
    eventUid: string,
    occurrenceKey: string,
    state: EventCheckState
  ): Promise<EventCheck> {
    return invoke<EventCheck>("set_event_check", {
      eventUid,
      occurrenceKey,
      checkState: state,
    });
  }

  clearEventCheck(eventUid: string, occurrenceKey: string): Promise<void> {
    return invoke<void>("clear_event_check", { eventUid, occurrenceKey });
  }

  syncIcsFeed(calendarId: string): Promise<SyncFeedResult> {
    return invoke<SyncFeedResult>("sync_ics_feed", { calendarId });
  }

  discoverCaldav(
    serverUrl: string,
    username: string,
    password: string
  ): Promise<DiscoveredCaldavCalendar[]> {
    return invoke<DiscoveredCaldavCalendar[]>("discover_caldav", {
      serverUrl,
      username,
      password,
    });
  }

  syncCaldav(calendarId: string): Promise<CaldavSyncResult> {
    return invoke<CaldavSyncResult>("sync_caldav", { calendarId });
  }

  moveItem(uid: string, targetCalendarId: string): Promise<void> {
    return invoke<void>("move_item", { uid, targetCalendarId });
  }

  renameCaldavCalendar(calendarId: string, name: string): Promise<void> {
    return invoke<void>("rename_caldav", { calendarId, name });
  }

  importIcs(icsText: string, calendarId = DEFAULT_CALENDAR_ID): Promise<number> {
    return invoke<number>("import_ics", { icsText, calendarId });
  }

  exportIcs(calendarId?: string): Promise<string> {
    return invoke<string>("export_ics", { calendarId: calendarId ?? null });
  }
}

// =========================================================================
// Browser LocalStorage Fallback (for Vite dev server & web preview)
// =========================================================================
const LS_CALENDARS = "valdav:v1:calendars";
const LS_ITEMS = "valdav:v1:items";
const LS_CHECKS = "valdav:v1:event_checks";
const LS_PENDING = "valdav:v1:pending_deletes";

function makeDefaultPersonalCalendar(): Calendar {
  const now = new Date().toISOString();
  return {
    id: DEFAULT_CALENDAR_ID,
    name: "Personal",
    color: "#4f46e5",
    source_type: "local",
    feed_url: null,
    caldav_username: null,
    caldav_password: null,
    supported_components: ["VEVENT", "VTODO", "VJOURNAL"],
    read_only: false,
    enabled: true,
    ctag: null,
    sync_token: null,
    last_synced_at: null,
    last_error: null,
    created_at: now,
    updated_at: now,
  };
}

class BrowserStorageBackend implements StorageBackend {
  private readJson<T>(key: string, fallback: T): T {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return fallback;
      return JSON.parse(raw) as T;
    } catch {
      return fallback;
    }
  }

  private writeJson<T>(key: string, value: T): void {
    localStorage.setItem(key, JSON.stringify(value));
  }

  async listCalendars(): Promise<Calendar[]> {
    const raw = this.readJson<Calendar[]>(LS_CALENDARS, []);
    if (raw.length === 0) {
      const def = makeDefaultPersonalCalendar();
      this.writeJson(LS_CALENDARS, [def]);
      return [def];
    }
    // Backfill newly added fields cleanly for existing localStorage entries
    return raw.map((c) => ({
      ...c,
      caldav_username: c.caldav_username ?? null,
      caldav_password: c.caldav_password ?? null,
      supported_components: c.supported_components ?? [
        "VEVENT",
        "VTODO",
        "VJOURNAL",
      ],
    }));
  }

  async upsertCalendar(cal: Calendar): Promise<Calendar> {
    const cals = await this.listCalendars();
    const now = new Date().toISOString();
    const updated: Calendar = { ...cal, updated_at: now };
    const idx = cals.findIndex((c) => c.id === cal.id);
    if (idx >= 0) cals[idx] = updated;
    else cals.push(updated);
    this.writeJson(LS_CALENDARS, cals);
    return updated;
  }

  async deleteCalendar(calendarId: string): Promise<void> {
    if (calendarId === DEFAULT_CALENDAR_ID) return;
    const cals = (await this.listCalendars()).filter((c) => c.id !== calendarId);
    this.writeJson(LS_CALENDARS, cals);
    const items = this.readJson<CalItem[]>(LS_ITEMS, []).filter(
      (i) => i.calendar_id !== calendarId
    );
    this.writeJson(LS_ITEMS, items);
    this.writeJson(
      LS_PENDING,
      this.readJson<PendingDelete[]>(LS_PENDING, []).filter((p) => p.calendar_id !== calendarId)
    );
  }

  async listItems(): Promise<CalItem[]> {
    return this.readJson<CalItem[]>(LS_ITEMS, []).filter(
      (i) => i.sync_status !== "deleted"
    );
  }

  async upsertItem(item: CalItem): Promise<CalItem> {
    const items = this.readJson<CalItem[]>(LS_ITEMS, []);
    const now = new Date().toISOString();
    const clean: CalItem = {
      ...item,
      _virtual: undefined,
      updated_at: now,
      created_at: item.created_at || now,
      sync_status:
        item.sync_status === "synced" ? "dirty" : item.sync_status || "local",
    };
    clean.raw_ical = `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Valdav//EN\r\n${serializeItemToComponent(clean)}\r\nEND:VCALENDAR`;
    const idx = items.findIndex(
      (x) => x.uid === clean.uid && (x.recurrence_id ?? null) === (clean.recurrence_id ?? null)
    );
    if (idx >= 0) items[idx] = clean;
    else items.push(clean);
    this.writeJson(LS_ITEMS, items);
    return clean;
  }

  async deleteItem(uid: string): Promise<void> {
    const items = this.readJson<CalItem[]>(LS_ITEMS, []);
    const idx = items.findIndex((x) => x.uid === uid);
    if (idx < 0) return;
    const target = items[idx];
    // Preserve tombstone for previously synced CalDAV items so DELETE pushes to server
    if (
      target.href &&
      (target.sync_status === "synced" || target.sync_status === "dirty")
    ) {
      items[idx] = {
        ...target,
        sync_status: "deleted",
        updated_at: new Date().toISOString(),
      };
      this.writeJson(LS_ITEMS, items);
    } else {
      items.splice(idx, 1);
      this.writeJson(LS_ITEMS, items);
    }
  }

  async listEventChecks(): Promise<EventCheck[]> {
    return this.readJson<EventCheck[]>(LS_CHECKS, []);
  }

  async setEventCheck(
    eventUid: string,
    occurrenceKey: string,
    state: EventCheckState
  ): Promise<EventCheck> {
    const checks = this.readJson<EventCheck[]>(LS_CHECKS, []);
    const key = eventCheckKey(eventUid, occurrenceKey);
    const entry: EventCheck = {
      event_uid: eventUid,
      occurrence_key: occurrenceKey,
      state,
      updated_at: new Date().toISOString(),
    };
    const idx = checks.findIndex(
      (c) => eventCheckKey(c.event_uid, c.occurrence_key) === key
    );
    if (idx >= 0) checks[idx] = entry;
    else checks.push(entry);
    this.writeJson(LS_CHECKS, checks);
    return entry;
  }

  async clearEventCheck(eventUid: string, occurrenceKey: string): Promise<void> {
    const key = eventCheckKey(eventUid, occurrenceKey);
    const checks = this.readJson<EventCheck[]>(LS_CHECKS, []).filter(
      (c) => eventCheckKey(c.event_uid, c.occurrence_key) !== key
    );
    this.writeJson(LS_CHECKS, checks);
  }

  async syncIcsFeed(calendarId: string): Promise<SyncFeedResult> {
    const cals = await this.listCalendars();
    const cal = cals.find((c) => c.id === calendarId);
    if (!cal || !cal.feed_url) {
      throw new Error("Calendar does not have an .ics feed URL configured.");
    }

    let icsText: string;
    try {
      const fetchTarget = import.meta.env.DEV
        ? `/__dev_ics_proxy?url=${encodeURIComponent(cal.feed_url)}`
        : cal.feed_url;
      const resp = await fetch(fetchTarget);
      if (!resp.ok) {
        throw new Error(`HTTP ${resp.status} ${resp.statusText}`);
      }
      icsText = await resp.text();
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Failed to fetch feed URL";
      const failedCal = await this.upsertCalendar({
        ...cal,
        last_error: message,
      });
      throw new Error(failedCal.last_error ?? message);
    }

    const parsed = parseIcs(icsText, calendarId);
    const allItems = this.readJson<CalItem[]>(LS_ITEMS, []);
    const existingForCal = allItems.filter((i) => i.calendar_id === calendarId);
    const otherItems = allItems.filter((i) => i.calendar_id !== calendarId);
    const incomingUids = new Set(parsed.items.map((i) => i.uid));
    const removedCount = existingForCal.filter(
      (i) => !incomingUids.has(i.uid)
    ).length;

    const syncedItems = parsed.items.map((item) => ({
      ...item,
      calendar_id: calendarId,
      sync_status: "synced" as const,
    }));

    this.writeJson(LS_ITEMS, [...otherItems, ...syncedItems]);

    const updatedCal = await this.upsertCalendar({
      ...cal,
      name: cal.name || parsed.calendarName || "Subscribed Calendar",
      last_synced_at: new Date().toISOString(),
      last_error: null,
    });

    return {
      calendar: updatedCal,
      imported_count: syncedItems.length,
      removed_count: removedCount,
    };
  }

  async discoverCaldav(
    serverUrl: string,
    username: string,
    password: string
  ): Promise<DiscoveredCaldavCalendar[]> {
    return discoverCaldavCalendarsBrowser(serverUrl, username, password);
  }

  async syncCaldav(calendarId: string): Promise<CaldavSyncResult> {
    const cals = await this.listCalendars();
    const cal = cals.find((c) => c.id === calendarId);
    if (!cal || cal.source_type !== "caldav") {
      throw new Error("Calendar is not a CalDAV calendar.");
    }

    const startItems = this.readJson<CalItem[]>(LS_ITEMS, []);
    const calItems = startItems.filter((i) => i.calendar_id === calendarId);
    const pending = this.readJson<PendingDelete[]>(LS_PENDING, []).filter(
      (p) => p.calendar_id === calendarId
    );

    // Last-modified time per series, to detect edits made during the network round-trip
    const snapshot = new Map<string, string>();
    for (const i of calItems) {
      if ((snapshot.get(i.uid) ?? "") < i.updated_at) snapshot.set(i.uid, i.updated_at);
    }
    const maxUpdated = (items: CalItem[], uid: string) =>
      items
        .filter((i) => i.uid === uid && i.calendar_id === calendarId)
        .reduce<string | undefined>((m, i) => (m === undefined || i.updated_at > m ? i.updated_at : m), undefined);

    try {
      const outcome = await syncCaldavCalendarBrowser(cal, calItems, pending);
      const removedSet = new Set(outcome.removedUids);

      // Re-read: other calendars/items may have changed while we were online
      const current = this.readJson<CalItem[]>(LS_ITEMS, []);
      const touched = new Set<string>([...removedSet, ...outcome.syncedItems.map((i) => i.uid)]);
      const skip = new Set<string>();
      for (const uid of touched) {
        if (maxUpdated(current, uid) !== snapshot.get(uid)) skip.add(uid);
      }

      const syncedUids = new Set(outcome.syncedItems.map((i) => i.uid));
      const next = current.filter((i) => {
        if (i.calendar_id !== calendarId) return true;
        if (skip.has(i.uid)) return true; // newer local edit wins
        if (removedSet.has(i.uid) || syncedUids.has(i.uid)) return false;
        return i.sync_status !== "deleted";
      });
      for (const i of outcome.syncedItems) if (!skip.has(i.uid)) next.push(i);
      this.writeJson(LS_ITEMS, next);

      if (outcome.deletedPending.length) {
        const done = new Set(outcome.deletedPending);
        this.writeJson(
          LS_PENDING,
          this.readJson<PendingDelete[]>(LS_PENDING, []).filter(
            (p) => !(p.calendar_id === calendarId && done.has(p.href))
          )
        );
      }

      // Re-read the calendar so a rename made during the sync is kept
      const fresh = (await this.listCalendars()).find((c) => c.id === calendarId) ?? cal;
      const warning =
        outcome.skippedCount > 0
          ? `Not uploaded: ${outcome.skippedCount} item(s) of type ${outcome.skippedKinds.join(", ")} because this calendar does not accept them. Move them to another calendar.`
          : null;
      const updatedCal = await this.upsertCalendar({
        ...fresh,
        last_synced_at: new Date().toISOString(),
        last_error: warning,
      });

      return {
        calendar: updatedCal,
        pushed_count: outcome.pushedCount,
        pulled_count: outcome.pulledCount,
        deleted_count: outcome.deletedCount,
        skipped_count: outcome.skippedCount,
        skipped_kinds: outcome.skippedKinds,
      };
    } catch (err) {
      const message = errorText(err, "CalDAV sync failed");
      const fresh = (await this.listCalendars()).find((c) => c.id === calendarId) ?? cal;
      await this.upsertCalendar({ ...fresh, last_error: message });
      throw err;
    }
  }

  async moveItem(uid: string, targetCalendarId: string): Promise<void> {
    const items = this.readJson<CalItem[]>(LS_ITEMS, []);
    const rows = items.filter((i) => i.uid === uid);
    if (rows.length === 0) throw new Error("Item not found.");
    const sourceId = rows[0].calendar_id;
    if (sourceId === targetCalendarId) return;
    if (rows.some((r) => r.sync_status === "deleted")) {
      throw new Error("This item is being deleted and cannot be moved.");
    }
    const cals = await this.listCalendars();
    const source = cals.find((c) => c.id === sourceId);
    const target = cals.find((c) => c.id === targetCalendarId);
    if (!source || !target) throw new Error("Calendar not found.");
    if (source.read_only) throw new Error(`"${source.name}" is read-only, so items cannot be moved out of it.`);
    if (target.read_only) throw new Error(`"${target.name}" is read-only, so items cannot be moved into it.`);
    const kind = rows[0].kind;
    if (target.supported_components.length > 0 && !target.supported_components.includes(kind)) {
      throw new Error(`"${target.name}" does not accept ${kind} items.`);
    }

    if (source.source_type === "caldav") {
      const ref = rows.find((r) => r.href && (r.sync_status === "synced" || r.sync_status === "dirty"));
      if (ref?.href) {
        const pending = this.readJson<PendingDelete[]>(LS_PENDING, []).filter(
          (p) => !(p.calendar_id === sourceId && p.href === ref.href)
        );
        pending.push({ calendar_id: sourceId, href: ref.href, etag: ref.etag });
        this.writeJson(LS_PENDING, pending);
      }
    }

    const now = new Date().toISOString();
    this.writeJson(
      LS_ITEMS,
      items.map((i) =>
        i.uid === uid
          ? { ...i, calendar_id: targetCalendarId, href: null, etag: null, sync_status: "local" as const, updated_at: now }
          : i
      )
    );
  }

  async renameCaldavCalendar(calendarId: string, name: string): Promise<void> {
    const cal = (await this.listCalendars()).find((c) => c.id === calendarId);
    if (!cal) throw new Error("Calendar not found.");
    await renameCaldavBrowser(cal, name);
  }

  async importIcs(icsText: string, calendarId = DEFAULT_CALENDAR_ID): Promise<number> {
    const parsed = parseIcs(icsText, calendarId);
    const items = this.readJson<CalItem[]>(LS_ITEMS, []);
    const keyOf = (i: CalItem) => `${i.uid}|${i.recurrence_id ?? ""}`;
    const byUid = new Map(items.map((i) => [keyOf(i), i]));
    for (const incoming of parsed.items) {
      byUid.set(keyOf(incoming), { ...incoming, calendar_id: calendarId });
    }
    this.writeJson(LS_ITEMS, Array.from(byUid.values()));
    return parsed.items.length;
  }

  async exportIcs(calendarId?: string): Promise<string> {
    const items = await this.listItems();
    const filtered = calendarId
      ? items.filter((i) => i.calendar_id === calendarId)
      : items;
    return serializeItemsToIcs(filtered, "Valdav");
  }
}

export const storage: StorageBackend = isTauriRuntime()
  ? new TauriStorageBackend()
  : new BrowserStorageBackend();
