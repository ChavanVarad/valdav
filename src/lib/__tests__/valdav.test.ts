import { describe, expect, it } from "vitest";
import { parseIcs, serializeItemsToIcs } from "../ical";
import {
  dailyJournalUid,
  eventCheckKey,
  expandEventOccurrences,
  isEventOccurrencePast,
  makeVirtualDailyJournal,
  resolveEventChecked,
} from "../dates";
import type { CalItem, EventCheck } from "../../types";

describe("RFC 5545 iCalendar parsing & serialization", () => {
  it("parses Google Calendar style VEVENTs, folded lines, VTODO, and VJOURNAL", () => {
    const sampleIcs = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//Google Inc//Google Calendar 70.9054//EN",
      "X-WR-CALNAME:Work Google Cal",
      "BEGIN:VEVENT",
      "UID:gcal-123@google.com",
      "DTSTART:20261214T150000Z",
      "DTEND:20261214T160000Z",
      "SUMMARY:Weekly Sync",
      "DESCRIPTION:Agenda line 1\\nAgenda line 2",
      " with folded continuation",
      "LOCATION:Room 4B",
      "RRULE:FREQ=WEEKLY;BYDAY=MO,WE",
      "END:VEVENT",
      "BEGIN:VTODO",
      "UID:todo-1@valdav.local",
      "SUMMARY:Ship Valdav",
      "DUE;VALUE=DATE:20261214",
      "PRIORITY:1",
      "STATUS:IN-PROCESS",
      "PERCENT-COMPLETE:50",
      "CATEGORIES:dev,tauri",
      "END:VTODO",
      "BEGIN:VJOURNAL",
      "UID:daily-2026-12-14@valdav.local",
      "DTSTART;VALUE=DATE:20261214",
      "SUMMARY:Monday, December 14, 2026",
      "DESCRIPTION:# Today\\n- [x] Built Valdav",
      "X-VALDAV-DAILY:TRUE",
      "END:VJOURNAL",
      "END:VCALENDAR",
    ].join("\r\n");

    const parsed = parseIcs(sampleIcs, "feed-gcal");
    expect(parsed.calendarName).toBe("Work Google Cal");
    expect(parsed.items).toHaveLength(3);

    const [ev, todo, journal] = parsed.items;
    expect(ev.kind).toBe("VEVENT");
    expect(ev.uid).toBe("gcal-123@google.com");
    expect(ev.description).toBe("Agenda line 1\nAgenda line 2with folded continuation");
    expect(ev.rrule).toBe("FREQ=WEEKLY;BYDAY=MO,WE");

    expect(todo.kind).toBe("VTODO");
    expect(todo.due).toBe("2026-12-14");
    expect(todo.priority).toBe(1);
    expect(todo.percent_complete).toBe(50);
    expect(todo.categories).toEqual(["dev", "tauri"]);

    expect(journal.kind).toBe("VJOURNAL");
    expect(journal.is_daily_default).toBe(true);
    expect(journal.journal_date).toBe("2026-12-14");
    expect(journal.description).toBe("# Today\n- [x] Built Valdav");

    // Round-trip serialization
    const exported = serializeItemsToIcs(parsed.items, "Valdav");
    const reparsed = parseIcs(exported);
    expect(reparsed.items).toHaveLength(3);
    expect(reparsed.items[2].is_daily_default).toBe(true);
    expect(reparsed.items[2].description).toBe("# Today\n- [x] Built Valdav");
  });
});

describe("Daily VJOURNAL & Event occurrence checkbox rules", () => {
  it("presumes every day has a default virtual VJOURNAL", () => {
    const j = makeVirtualDailyJournal("2026-12-14");
    expect(j.kind).toBe("VJOURNAL");
    expect(j.uid).toBe(dailyJournalUid("2026-12-14"));
    expect(j.is_daily_default).toBe(true);
    expect(j.journal_date).toBe("2026-12-14");
    expect(j._virtual).toBe(true);
  });

  it("auto-checks past VEVENTs in Agenda view and respects explicit overrides", () => {
    const ev: CalItem = {
      uid: "gcal-standup@google.com",
      calendar_id: "feed-gcal",
      kind: "VEVENT",
      summary: "Morning Standup",
      description: "",
      location: null,
      dtstart: "2026-12-14T09:00:00",
      dtend: "2026-12-14T09:30:00",
      due: null,
      all_day: false,
      status: "CONFIRMED",
      priority: 0,
      percent_complete: 0,
      completed_at: null,
      categories: [],
      rrule: "FREQ=DAILY;COUNT=3",
      is_daily_default: false,
      journal_date: null,
      raw_ical: null,
      etag: null,
      href: null,
      sync_status: "synced",
      created_at: "2026-12-14T00:00:00Z",
      updated_at: "2026-12-14T00:00:00Z",
    };

    const occs = expandEventOccurrences(ev, "2026-12-14", "2026-12-16");
    expect(occs).toHaveLength(3);

    const mondayOcc = occs[0];
    const beforeEnd = new Date(2026, 11, 14, 9, 15, 0);
    const afterEnd = new Date(2026, 11, 14, 9, 31, 0);

    expect(isEventOccurrencePast(mondayOcc, beforeEnd)).toBe(false);
    expect(isEventOccurrencePast(mondayOcc, afterEnd)).toBe(true);

    // Before event ends -> unchecked
    const r1 = resolveEventChecked(mondayOcc, {}, beforeEnd, true);
    expect(r1.checked).toBe(false);
    expect(r1.isAuto).toBe(false);

    // After event ends in Agenda -> automatically checked!
    const r2 = resolveEventChecked(mondayOcc, {}, afterEnd, true);
    expect(r2.checked).toBe(true);
    expect(r2.isAuto).toBe(true);

    // User manually unchecks past event -> stays unchecked!
    const checks: Record<string, EventCheck> = {
      [eventCheckKey(mondayOcc.item.uid, mondayOcc.occurrenceKey)]: {
        event_uid: mondayOcc.item.uid,
        occurrence_key: mondayOcc.occurrenceKey,
        state: "unchecked",
        updated_at: afterEnd.toISOString(),
      },
    };
    const r3 = resolveEventChecked(mondayOcc, checks, afterEnd, true);
    expect(r3.checked).toBe(false);
    expect(r3.isAuto).toBe(false);

    // Next day's occurrence is independent
    const tuesdayOcc = occs[1];
    const r4 = resolveEventChecked(tuesdayOcc, checks, beforeEnd, true);
    expect(r4.checked).toBe(false);
  });
});
