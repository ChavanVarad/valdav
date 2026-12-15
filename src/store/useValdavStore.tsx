import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import type {
  CalItem,
  CaldavSyncResult,
  Calendar,
  ComponentKind,
  DiscoveredCaldavCalendar,
  EventCheck,
  EventOccurrence,
  SyncFeedResult,
} from "../types";
import {
  DEFAULT_CALENDAR_ID,
  dailyJournalUid,
  eventCheckKey,
  makeVirtualDailyJournal,
  resolveEventChecked,
} from "../lib/dates";
import { storage } from "../lib/storage";

export type SyncAnyResult =
  | ({ type: "ics_feed" } & SyncFeedResult)
  | ({ type: "caldav" } & CaldavSyncResult);

interface ValdavContextValue {
  calendars: Calendar[];
  items: CalItem[];
  eventChecks: Record<string, EventCheck>;
  defaultCalendarId: string;
  setDefaultCalendarId: (calendarId: string) => void;
  resolveTargetCalendarId: (kind: ComponentKind) => string;
  loading: boolean;
  syncingIds: Record<string, boolean>;
  now: Date;
  saveItem: (item: CalItem) => Promise<CalItem>;
  deleteItem: (uid: string) => Promise<void>;
  toggleTodo: (item: CalItem) => Promise<void>;
  toggleEventCheck: (occ: EventOccurrence, autoCheckPast: boolean) => Promise<void>;
  getDailyJournal: (dateKey: string) => CalItem;
  getJournalsForDate: (dateKey: string) => CalItem[];
  addIcsFeedCalendar: (input: {
    name: string;
    feedUrl: string;
    color: string;
  }) => Promise<SyncFeedResult>;
  discoverCaldav: (
    serverUrl: string,
    username: string,
    password: string
  ) => Promise<DiscoveredCaldavCalendar[]>;
  addCaldavCalendar: (input: {
    name: string;
    url: string;
    color: string;
    username: string;
    password: string;
    components: ComponentKind[];
    ctag?: string | null;
  }) => Promise<CaldavSyncResult>;
  syncCalendar: (calendarId: string) => Promise<SyncAnyResult>;
  syncAllFeeds: () => Promise<void>;
  toggleCalendarEnabled: (calendarId: string) => Promise<void>;
  deleteCalendar: (calendarId: string) => Promise<void>;
  importIcsText: (icsText: string, calendarId?: string) => Promise<number>;
  exportIcsText: (calendarId?: string) => Promise<string>;
  refreshAll: () => Promise<void>;
}

const DEFAULT_CAL_STORAGE_KEY = "valdav:defaultCalendarId";

const ValdavContext = createContext<ValdavContextValue | null>(null);

export function ValdavProvider({ children }: { children: React.ReactNode }) {
  const [calendars, setCalendars] = useState<Calendar[]>([]);
  const [items, setItems] = useState<CalItem[]>([]);
  const [eventChecks, setEventChecks] = useState<Record<string, EventCheck>>({});
  const [defaultCalendarId, setDefaultCalendarIdState] = useState<string>(
    () => localStorage.getItem(DEFAULT_CAL_STORAGE_KEY) || DEFAULT_CALENDAR_ID
  );
  const [loading, setLoading] = useState(true);
  const [syncingIds, setSyncingIds] = useState<Record<string, boolean>>({});
  const [now, setNow] = useState(() => new Date());

  const setDefaultCalendarId = useCallback((calendarId: string) => {
    setDefaultCalendarIdState(calendarId);
    localStorage.setItem(DEFAULT_CAL_STORAGE_KEY, calendarId);
  }, []);

  // Tick every 30s so Agenda view auto-checks past VEVENTs in real time
  useEffect(() => {
    const id = window.setInterval(() => {
      setNow(new Date());
    }, 30_000);
    return () => window.clearInterval(id);
  }, []);

  const refreshAll = useCallback(async () => {
    const [cals, loadedItems, checks] = await Promise.all([
      storage.listCalendars(),
      storage.listItems(),
      storage.listEventChecks(),
    ]);
    setCalendars(cals);
    setItems(loadedItems);
    const map: Record<string, EventCheck> = {};
    for (const c of checks) {
      map[eventCheckKey(c.event_uid, c.occurrence_key)] = c;
    }
    setEventChecks(map);
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        await refreshAll();
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [refreshAll]);

  // Ensure defaultCalendarId points to an existing writable calendar
  const effectiveDefaultCalendarId = useMemo(() => {
    const found = calendars.find(
      (c) => c.id === defaultCalendarId && !c.read_only
    );
    return found ? found.id : DEFAULT_CALENDAR_ID;
  }, [calendars, defaultCalendarId]);

  const resolveTargetCalendarId = useCallback(
    (kind: ComponentKind): string => {
      const def = calendars.find(
        (c) => c.id === effectiveDefaultCalendarId && !c.read_only
      );
      if (
        def &&
        (def.supported_components.length === 0 ||
          def.supported_components.includes(kind))
      ) {
        return def.id;
      }
      // Fallback: find any enabled writable CalDAV calendar that supports this component
      const matchingCaldav = calendars.find(
        (c) =>
          c.source_type === "caldav" &&
          !c.read_only &&
          c.enabled &&
          c.supported_components.includes(kind)
      );
      return matchingCaldav?.id ?? DEFAULT_CALENDAR_ID;
    },
    [calendars, effectiveDefaultCalendarId]
  );

  const saveItem = useCallback(async (item: CalItem): Promise<CalItem> => {
    const saved = await storage.upsertItem(item);
    setItems((prev) => {
      const idx = prev.findIndex(
        (x) => x.uid === saved.uid && (x.recurrence_id ?? null) === (saved.recurrence_id ?? null)
      );
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = saved;
        return next;
      }
      return [...prev, saved];
    });
    return saved;
  }, []);

  const deleteItem = useCallback(async (uid: string) => {
    await storage.deleteItem(uid);
    setItems((prev) => prev.filter((x) => x.uid !== uid));
  }, []);

  const toggleTodo = useCallback(
    async (item: CalItem) => {
      if (item.kind !== "VTODO") return;
      const done = item.status === "COMPLETED";
      const next: CalItem = {
        ...item,
        status: done ? "NEEDS-ACTION" : "COMPLETED",
        percent_complete: done ? 0 : 100,
        completed_at: done ? null : new Date().toISOString(),
      };
      await saveItem(next);
    },
    [saveItem]
  );

  const toggleEventCheck = useCallback(
    async (occ: EventOccurrence, autoCheckPast: boolean) => {
      const current = resolveEventChecked(occ, eventChecks, now, autoCheckPast);
      const nextState = current.checked ? "unchecked" : "checked";
      const saved = await storage.setEventCheck(
        occ.item.uid,
        occ.occurrenceKey,
        nextState
      );
      setEventChecks((prev) => ({
        ...prev,
        [eventCheckKey(saved.event_uid, saved.occurrence_key)]: saved,
      }));
    },
    [eventChecks, now]
  );

  const getDailyJournal = useCallback(
    (dateKey: string): CalItem => {
      const expectedUid = dailyJournalUid(dateKey);
      const existing = items.find(
        (i) =>
          i.kind === "VJOURNAL" &&
          (i.uid === expectedUid ||
            (i.is_daily_default && i.journal_date === dateKey))
      );
      if (existing) return existing;
      return makeVirtualDailyJournal(
        dateKey,
        resolveTargetCalendarId("VJOURNAL")
      );
    },
    [items, resolveTargetCalendarId]
  );

  const getJournalsForDate = useCallback(
    (dateKey: string): CalItem[] => {
      const daily = getDailyJournal(dateKey);
      const extras = items
        .filter(
          (i) =>
            i.kind === "VJOURNAL" &&
            i.uid !== daily.uid &&
            (i.journal_date === dateKey || i.dtstart?.slice(0, 10) === dateKey)
        )
        .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
      return [daily, ...extras];
    },
    [getDailyJournal, items]
  );

  const syncCalendar = useCallback(
    async (calendarId: string): Promise<SyncAnyResult> => {
      const cal = calendars.find((c) => c.id === calendarId);
      setSyncingIds((prev) => ({ ...prev, [calendarId]: true }));
      try {
        if (cal?.source_type === "caldav") {
          const res = await storage.syncCaldav(calendarId);
          await refreshAll();
          return { type: "caldav", ...res };
        }
        const res = await storage.syncIcsFeed(calendarId);
        await refreshAll();
        return { type: "ics_feed", ...res };
      } catch (err) {
        await refreshAll();
        throw err;
      } finally {
        setSyncingIds((prev) => ({ ...prev, [calendarId]: false }));
      }
    },
    [calendars, refreshAll]
  );

  const addIcsFeedCalendar = useCallback(
    async (input: { name: string; feedUrl: string; color: string }) => {
      const nowIso = new Date().toISOString();
      const id = `feed-${crypto.randomUUID()}`;
      const cal: Calendar = {
        id,
        name: input.name.trim() || "Google Calendar",
        color: input.color,
        source_type: "ics_feed",
        feed_url: input.feedUrl.trim(),
        caldav_username: null,
        caldav_password: null,
        supported_components: ["VEVENT"],
        read_only: true,
        enabled: true,
        ctag: null,
        sync_token: null,
        last_synced_at: null,
        last_error: null,
        created_at: nowIso,
        updated_at: nowIso,
      };
      await storage.upsertCalendar(cal);
      await refreshAll();
      setSyncingIds((prev) => ({ ...prev, [id]: true }));
      try {
        const res = await storage.syncIcsFeed(id);
        await refreshAll();
        return res;
      } catch (err) {
        await refreshAll();
        throw err;
      } finally {
        setSyncingIds((prev) => ({ ...prev, [id]: false }));
      }
    },
    [refreshAll]
  );

  const discoverCaldav = useCallback(
    (serverUrl: string, username: string, password: string) =>
      storage.discoverCaldav(serverUrl, username, password),
    []
  );

  const addCaldavCalendar = useCallback(
    async (input: {
      name: string;
      url: string;
      color: string;
      username: string;
      password: string;
      components: ComponentKind[];
      ctag?: string | null;
    }): Promise<CaldavSyncResult> => {
      const nowIso = new Date().toISOString();
      // Deduplicate if same collection URL already connected
      const existing = calendars.find(
        (c) => c.source_type === "caldav" && c.feed_url === input.url
      );
      const id = existing?.id ?? `caldav-${crypto.randomUUID()}`;
      const cal: Calendar = {
        id,
        name: input.name.trim() || "Nextcloud Calendar",
        color: input.color || "#0082c9",
        source_type: "caldav",
        feed_url: input.url.trim(),
        caldav_username: input.username.trim(),
        caldav_password: input.password,
        supported_components:
          input.components.length > 0
            ? input.components
            : ["VEVENT", "VTODO", "VJOURNAL"],
        read_only: false,
        enabled: true,
        ctag: input.ctag ?? null,
        sync_token: null,
        last_synced_at: existing?.last_synced_at ?? null,
        last_error: null,
        created_at: existing?.created_at ?? nowIso,
        updated_at: nowIso,
      };
      await storage.upsertCalendar(cal);
      await refreshAll();

      setSyncingIds((prev) => ({ ...prev, [id]: true }));
      try {
        const res = await storage.syncCaldav(id);
        await refreshAll();
        return res;
      } catch (err) {
        await refreshAll();
        throw err;
      } finally {
        setSyncingIds((prev) => ({ ...prev, [id]: false }));
      }
    },
    [calendars, refreshAll]
  );

  const syncAllFeeds = useCallback(async () => {
    const remote = calendars.filter(
      (c) =>
        (c.source_type === "ics_feed" || c.source_type === "caldav") &&
        c.enabled
    );
    await Promise.allSettled(remote.map((c) => syncCalendar(c.id)));
  }, [calendars, syncCalendar]);

  const toggleCalendarEnabled = useCallback(
    async (calendarId: string) => {
      const cal = calendars.find((c) => c.id === calendarId);
      if (!cal) return;
      const updated = await storage.upsertCalendar({
        ...cal,
        enabled: !cal.enabled,
      });
      setCalendars((prev) =>
        prev.map((c) => (c.id === calendarId ? updated : c))
      );
    },
    [calendars]
  );

  const deleteCalendar = useCallback(
    async (calendarId: string) => {
      await storage.deleteCalendar(calendarId);
      if (calendarId === defaultCalendarId) {
        setDefaultCalendarId(DEFAULT_CALENDAR_ID);
      }
      await refreshAll();
    },
    [defaultCalendarId, refreshAll, setDefaultCalendarId]
  );

  const importIcsText = useCallback(
    async (icsText: string, calendarId = DEFAULT_CALENDAR_ID) => {
      const count = await storage.importIcs(icsText, calendarId);
      await refreshAll();
      return count;
    },
    [refreshAll]
  );

  const exportIcsText = useCallback(
    async (calendarId?: string) => storage.exportIcs(calendarId),
    []
  );

  const value = useMemo<ValdavContextValue>(
    () => ({
      calendars,
      items,
      eventChecks,
      defaultCalendarId: effectiveDefaultCalendarId,
      setDefaultCalendarId,
      resolveTargetCalendarId,
      loading,
      syncingIds,
      now,
      saveItem,
      deleteItem,
      toggleTodo,
      toggleEventCheck,
      getDailyJournal,
      getJournalsForDate,
      addIcsFeedCalendar,
      discoverCaldav,
      addCaldavCalendar,
      syncCalendar,
      syncAllFeeds,
      toggleCalendarEnabled,
      deleteCalendar,
      importIcsText,
      exportIcsText,
      refreshAll,
    }),
    [
      calendars,
      items,
      eventChecks,
      effectiveDefaultCalendarId,
      setDefaultCalendarId,
      resolveTargetCalendarId,
      loading,
      syncingIds,
      now,
      saveItem,
      deleteItem,
      toggleTodo,
      toggleEventCheck,
      getDailyJournal,
      getJournalsForDate,
      addIcsFeedCalendar,
      discoverCaldav,
      addCaldavCalendar,
      syncCalendar,
      syncAllFeeds,
      toggleCalendarEnabled,
      deleteCalendar,
      importIcsText,
      exportIcsText,
      refreshAll,
    ]
  );

  return (
    <ValdavContext.Provider value={value}>{children}</ValdavContext.Provider>
  );
}

export function useValdav(): ValdavContextValue {
  const ctx = useContext(ValdavContext);
  if (!ctx) throw new Error("useValdav must be used within ValdavProvider");
  return ctx;
}
