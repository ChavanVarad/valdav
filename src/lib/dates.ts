import type { CalItem, EventCheck, EventOccurrence } from "../types";

export interface SkipSet {
  instants: Set<number>;
  days: Set<string>;
}

export const DEFAULT_CALENDAR_ID = "local-personal";

export function pad2(n: number): string {
  return n < 10 ? `0${n}` : `${n}`;
}

export function toDateKey(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function todayKey(now = new Date()): string {
  return toDateKey(now);
}

export function parseDateKey(key: string): Date {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 0, 0, 0, 0);
}

export function addDays(dateKey: string, delta: number): string {
  const d = parseDateKey(dateKey);
  d.setDate(d.getDate() + delta);
  return toDateKey(d);
}

export function addMonths(year: number, monthIndex: number, delta: number): { year: number; month: number } {
  const d = new Date(year, monthIndex + delta, 1);
  return { year: d.getFullYear(), month: d.getMonth() };
}

/** Parses ISO date ('YYYY-MM-DD') or ISO datetime ('YYYY-MM-DDTHH:mm:ss' or '...Z') to local Date */
export function parseIsoDateTime(value: string | null | undefined): Date | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return parseDateKey(trimmed);
  }
  const d = new Date(trimmed);
  if (Number.isNaN(d.getTime())) return null;
  return d;
}

export function extractDateKey(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const d = parseIsoDateTime(trimmed);
  return d ? toDateKey(d) : null;
}

export function toLocalDateTimeInput(value: string | null | undefined): string {
  if (!value) return "";
  const d = parseIsoDateTime(value);
  if (!d) return "";
  return `${toDateKey(d)}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

export function formatTime(d: Date): string {
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
}

export function formatHumanDate(dateKey: string): string {
  const d = parseDateKey(dateKey);
  return d.toLocaleDateString(undefined, {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}

export function formatShortDate(dateKey: string): string {
  const d = parseDateKey(dateKey);
  return d.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
}

export function formatDayHeader(dateKey: string): string {
  const today = todayKey();
  if (dateKey === today) return "Today";
  if (dateKey === addDays(today, -1)) return "Yesterday";
  if (dateKey === addDays(today, 1)) return "Tomorrow";
  const d = parseDateKey(dateKey);
  return d.toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

export function dailyJournalUid(dateKey: string): string {
  return `daily-${dateKey}@valdav.local`;
}

export function makeVirtualDailyJournal(
  dateKey: string,
  calendarId = DEFAULT_CALENDAR_ID
): CalItem {
  const nowIso = new Date().toISOString();
  return {
    uid: dailyJournalUid(dateKey),
    calendar_id: calendarId,
    kind: "VJOURNAL",
    summary: formatHumanDate(dateKey),
    description: "",
    location: null,
    dtstart: dateKey,
    dtend: null,
    due: null,
    all_day: true,
    status: "DRAFT",
    priority: 0,
    percent_complete: 0,
    completed_at: null,
    categories: ["daily"],
    rrule: null,
    is_daily_default: true,
    journal_date: dateKey,
    raw_ical: null,
    etag: null,
    href: null,
    sync_status: "local",
    created_at: nowIso,
    updated_at: nowIso,
    _virtual: true,
  };
}

/** Returns 42 date keys (6 weeks, Monday-start) for a calendar month grid */
export function getMonthGrid(year: number, monthIndex: number): string[] {
  const first = new Date(year, monthIndex, 1);
  // Monday = 0 ... Sunday = 6
  const startOffset = (first.getDay() + 6) % 7;
  const startDate = new Date(year, monthIndex, 1 - startOffset);
  const cells: string[] = [];
  for (let i = 0; i < 42; i++) {
    const d = new Date(startDate);
    d.setDate(startDate.getDate() + i);
    cells.push(toDateKey(d));
  }
  return cells;
}

/** Returns 7 date keys (Monday..Sunday) for the week containing dateKey */
export function getWeekGrid(dateKey: string): string[] {
  const d = parseDateKey(dateKey);
  const offset = (d.getDay() + 6) % 7;
  const monday = new Date(d);
  monday.setDate(d.getDate() - offset);
  const days: string[] = [];
  for (let i = 0; i < 7; i++) {
    const cur = new Date(monday);
    cur.setDate(monday.getDate() + i);
    days.push(toDateKey(cur));
  }
  return days;
}

const WEEKDAY_MAP: Record<string, number> = {
  SU: 0,
  MO: 1,
  TU: 2,
  WE: 3,
  TH: 4,
  FR: 5,
  SA: 6,
};

interface ParsedRRule {
  freq: "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY";
  interval: number;
  count?: number;
  until?: Date;
  byDay?: number[];
}

function parseRRule(rrule: string): ParsedRRule | null {
  const parts: Record<string, string> = {};
  for (const token of rrule.replace(/^RRULE:/i, "").split(";")) {
    const [k, v] = token.split("=");
    if (k && v) parts[k.toUpperCase()] = v.toUpperCase();
  }
  const freq = parts.FREQ as ParsedRRule["freq"] | undefined;
  if (!freq || !["DAILY", "WEEKLY", "MONTHLY", "YEARLY"].includes(freq)) {
    return null;
  }
  const interval = Math.max(1, parseInt(parts.INTERVAL || "1", 10) || 1);
  const count = parts.COUNT ? parseInt(parts.COUNT, 10) : undefined;
  let until: Date | undefined;
  if (parts.UNTIL) {
    const m = parts.UNTIL.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?/);
    if (m) {
      const [, y, mo, da, h = "23", mi = "59", s = "59", z] = m;
      until = z
        ? new Date(Date.UTC(+y, +mo - 1, +da, +h, +mi, +s))
        : new Date(+y, +mo - 1, +da, +h, +mi, +s);
    }
  }
  const byDay = parts.BYDAY
    ? parts.BYDAY.split(",")
        .map((d) => WEEKDAY_MAP[d.slice(-2)])
        .filter((v): v is number => v !== undefined)
    : undefined;

  return { freq, interval, count, until, byDay };
}

/**
 * Expands a VEVENT (including multi-day & RRULE) into EventOccurrence items
 * intersecting the inclusive date window [rangeStartKey, rangeEndKey].
 */
export function expandEventOccurrences(
  item: CalItem,
  rangeStartKey: string,
  rangeEndKey: string,
  skip?: SkipSet
): EventOccurrence[] {
  if (item.kind !== "VEVENT" || !item.dtstart) return [];

  const baseStart = parseIsoDateTime(item.dtstart);
  if (!baseStart) return [];

  const rawEnd = parseIsoDateTime(item.dtend);
  let durationMs: number;
  if (item.all_day) {
    if (rawEnd && rawEnd.getTime() > baseStart.getTime()) {
      durationMs = rawEnd.getTime() - baseStart.getTime();
    } else {
      durationMs = 24 * 60 * 60 * 1000;
    }
  } else if (rawEnd && rawEnd.getTime() >= baseStart.getTime()) {
    durationMs = rawEnd.getTime() - baseStart.getTime();
  } else {
    durationMs = 60 * 60 * 1000; // default 1 hour if no dtend
  }

  const winStart = parseDateKey(rangeStartKey);
  const winEnd = parseDateKey(rangeEndKey);
  winEnd.setHours(23, 59, 59, 999);

  const emitSpan = (occStart: Date): EventOccurrence[] => {
    if (skip && (skip.instants.has(occStart.getTime()) || skip.days.has(toDateKey(occStart)))) {
      return [];
    }
    const occEnd = new Date(occStart.getTime() + durationMs);
    if (occEnd.getTime() <= winStart.getTime() && occStart.getTime() < winStart.getTime()) {
      return [];
    }
    if (occStart.getTime() > winEnd.getTime()) return [];

    // For all-day events, RFC 5545 DTEND is exclusive (e.g. 2026-12-15 means ends at end of Dec 14)
    const effectiveLastDay = item.all_day
      ? new Date(occEnd.getTime() - 1)
      : occEnd.getTime() > occStart.getTime() &&
          occEnd.getHours() === 0 &&
          occEnd.getMinutes() === 0 &&
          occEnd.getSeconds() === 0
        ? new Date(occEnd.getTime() - 1)
        : occEnd;

    const results: EventOccurrence[] = [];
    const cursor = new Date(
      Math.max(
        new Date(occStart.getFullYear(), occStart.getMonth(), occStart.getDate()).getTime(),
        winStart.getTime()
      )
    );
    const lastDayFloor = new Date(
      Math.min(
        new Date(
          effectiveLastDay.getFullYear(),
          effectiveLastDay.getMonth(),
          effectiveLastDay.getDate()
        ).getTime(),
        parseDateKey(rangeEndKey).getTime()
      )
    );

    const occKeyBase = toDateKey(occStart);
    while (cursor.getTime() <= lastDayFloor.getTime()) {
      const dk = toDateKey(cursor);
      results.push({
        item,
        dateKey: dk,
        occurrenceKey: item.all_day
          ? occKeyBase
          : `${occKeyBase}T${pad2(occStart.getHours())}:${pad2(occStart.getMinutes())}`,
        startDate: occStart,
        endDate: occEnd,
        allDay: item.all_day,
      });
      cursor.setDate(cursor.getDate() + 1);
    }
    return results;
  };

  if (!item.rrule) {
    return emitSpan(baseStart);
  }

  const rule = parseRRule(item.rrule);
  if (!rule) {
    return emitSpan(baseStart);
  }

  const occurrences: EventOccurrence[] = [];
  let generated = 0;
  const maxSteps = 800;

  if (rule.freq === "WEEKLY" && rule.byDay && rule.byDay.length > 0) {
    const startWeekMonday = new Date(baseStart);
    const offset = (startWeekMonday.getDay() + 6) % 7;
    startWeekMonday.setDate(startWeekMonday.getDate() - offset);

    // Skip straight to near the window (only safe without COUNT)
    let w0 = 0;
    if (!rule.count) {
      const weeksGap = Math.floor(
        (winStart.getTime() - durationMs - startWeekMonday.getTime()) / (7 * 86400000)
      );
      w0 = Math.max(0, Math.floor(weeksGap / rule.interval) * rule.interval - rule.interval);
    }
    for (let w = w0; w < w0 + maxSteps; w += rule.interval) {
      const weekBase = new Date(startWeekMonday);
      weekBase.setDate(startWeekMonday.getDate() + w * 7);
      if (weekBase.getTime() > winEnd.getTime() + 7 * 86400000) break;
      if (rule.until && weekBase.getTime() > rule.until.getTime() + 7 * 86400000) break;

      for (let dOffset = 0; dOffset < 7; dOffset++) {
        const candidate = new Date(weekBase);
        candidate.setDate(weekBase.getDate() + dOffset);
        candidate.setHours(
          baseStart.getHours(),
          baseStart.getMinutes(),
          baseStart.getSeconds(),
          0
        );
        if (!rule.byDay.includes(candidate.getDay())) continue;
        if (candidate.getTime() < baseStart.getTime()) continue;
        if (rule.until && candidate.getTime() > rule.until.getTime()) return occurrences;
        generated++;
        if (rule.count && generated > rule.count) return occurrences;
        if (candidate.getTime() > winEnd.getTime()) return occurrences;
        occurrences.push(...emitSpan(candidate));
      }
    }
    return occurrences;
  }

  // Skip ahead to near the window (only safe without COUNT). Use the longest
  // possible step length so we never overshoot.
  let startStep = 0;
  if (!rule.count) {
    const dayMs = 86400000;
    const stepMs =
      rule.interval *
      (rule.freq === "DAILY" ? dayMs : rule.freq === "WEEKLY" ? 7 * dayMs : rule.freq === "MONTHLY" ? 31 * dayMs : 366 * dayMs);
    const gap = winStart.getTime() - durationMs - baseStart.getTime() - 2 * dayMs;
    startStep = Math.max(0, Math.floor(gap / stepMs) - 1);
  }

  for (let step = startStep; step < startStep + maxSteps; step++) {
    const candidate = new Date(baseStart);
    if (rule.freq === "DAILY") {
      candidate.setDate(baseStart.getDate() + step * rule.interval);
    } else if (rule.freq === "WEEKLY") {
      candidate.setDate(baseStart.getDate() + step * 7 * rule.interval);
    } else if (rule.freq === "MONTHLY") {
      candidate.setMonth(baseStart.getMonth() + step * rule.interval);
    } else if (rule.freq === "YEARLY") {
      candidate.setFullYear(baseStart.getFullYear() + step * rule.interval);
    }

    if (rule.until && candidate.getTime() > rule.until.getTime()) break;
    generated++;
    if (rule.count && generated > rule.count) break;
    if (candidate.getTime() > winEnd.getTime()) break;

    occurrences.push(...emitSpan(candidate));
  }

  return occurrences;
}

function occurrenceKeyFromStart(iso: string, allDay: boolean): string {
  if (iso.length === 10) return iso;
  const d = parseIsoDateTime(iso);
  if (!d) return iso;
  return allDay
    ? toDateKey(d)
    : `${toDateKey(d)}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

/**
 * Expands all VEVENTs for a window, correctly handling recurring series:
 * EXDATE exclusions, RECURRENCE-ID overrides (moved/edited single occurrences)
 * and cancelled items.
 */
export function expandAllEvents(
  items: CalItem[],
  rangeStartKey: string,
  rangeEndKey: string
): EventOccurrence[] {
  const groups = new Map<string, { master?: CalItem; overrides: CalItem[] }>();
  for (const it of items) {
    if (it.kind !== "VEVENT") continue;
    const g = groups.get(it.uid) ?? { overrides: [] };
    if (it.recurrence_id) g.overrides.push(it);
    else g.master = it;
    groups.set(it.uid, g);
  }

  const out: EventOccurrence[] = [];
  for (const g of groups.values()) {
    if (g.master && g.master.status !== "CANCELLED") {
      const skip: SkipSet = { instants: new Set(), days: new Set() };
      const addSkip = (iso: string) => {
        if (iso.length === 10) skip.days.add(iso);
        else {
          const d = parseIsoDateTime(iso);
          if (d) skip.instants.add(d.getTime());
        }
      };
      g.master.exdates?.forEach(addSkip);
      g.overrides.forEach((o) => addSkip(o.recurrence_id!));
      out.push(...expandEventOccurrences(g.master, rangeStartKey, rangeEndKey, skip));
    }
    for (const o of g.overrides) {
      if (o.status === "CANCELLED") continue;
      const key = occurrenceKeyFromStart(o.recurrence_id!, o.all_day);
      for (const occ of expandEventOccurrences({ ...o, rrule: null }, rangeStartKey, rangeEndKey)) {
        out.push({ ...occ, occurrenceKey: key });
      }
    }
    if (!g.master) continue;
  }
  return out;
}

export function eventCheckKey(eventUid: string, occurrenceKey: string): string {
  return `${eventUid}::${occurrenceKey}`;
}

/**
 * Determines whether the current time has passed a VEVENT occurrence.
 * - Timed event: true once `now >= endDate` (or `now >= startDate` if zero-duration).
 * - All-day event: true once the occurrence's dateKey is strictly before today.
 */
export function isEventOccurrencePast(occ: EventOccurrence, now = new Date()): boolean {
  if (occ.allDay) {
    return occ.dateKey < todayKey(now);
  }
  const threshold = occ.endDate.getTime() > occ.startDate.getTime()
    ? occ.endDate.getTime()
    : occ.startDate.getTime();
  return now.getTime() >= threshold;
}

/**
 * Resolves the effective checked state for a VEVENT occurrence.
 * - Explicit user override in `eventChecks` always wins ('checked' or 'unchecked').
 * - When `autoCheckPast` is true (Agenda view), past events without an explicit override
 *   automatically appear as checked!
 */
export function resolveEventChecked(
  occ: EventOccurrence,
  checks: Record<string, EventCheck>,
  now = new Date(),
  autoCheckPast = true
): { checked: boolean; isAuto: boolean; explicit: EventCheck | undefined } {
  const key = eventCheckKey(occ.item.uid, occ.occurrenceKey);
  const explicit = checks[key];
  if (explicit) {
    return {
      checked: explicit.state === "checked",
      isAuto: false,
      explicit,
    };
  }
  if (autoCheckPast && isEventOccurrencePast(occ, now)) {
    return { checked: true, isAuto: true, explicit: undefined };
  }
  return { checked: false, isAuto: false, explicit: undefined };
}
