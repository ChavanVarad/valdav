import { describe, expect, it } from "vitest";
import { expandEventOccurrences, getMonthGrid } from "../dates";
import { parseIcs } from "../ical";
import type { CalItem } from "../../types";

function ev(i: number, rrule: string | null, start = "2026-01-05T09:00:00"): CalItem {
  return {
    uid: `e${i}`, calendar_id: "c", kind: "VEVENT", summary: `Event ${i}`, description: "",
    location: null, dtstart: start, dtend: start.replace("09:00", "10:00"), due: null,
    all_day: false, status: "CONFIRMED", priority: 0, percent_complete: 0, completed_at: null,
    categories: [], rrule, is_daily_default: false, journal_date: null, raw_ical: null,
    etag: null, href: null, sync_status: "synced", created_at: "", updated_at: "",
  };
}

describe("scale", () => {
  for (const N of [1000, 10000]) {
    it(`expands month view over ${N} events (30% recurring)`, () => {
      const items = Array.from({ length: N }, (_, i) =>
        ev(i, i % 10 === 0 ? "FREQ=DAILY" : i % 10 === 1 ? "FREQ=WEEKLY;BYDAY=MO,WE" : i % 10 === 2 ? "FREQ=MONTHLY" : null,
          `2026-${String((i % 12) + 1).padStart(2, "0")}-05T09:00:00`));
      const grid = getMonthGrid(2026, 11);
      const t = performance.now();
      let n = 0;
      for (const it of items) n += expandEventOccurrences(it, grid[0], grid[41]).length;
      const ms = performance.now() - t;
      console.log(`N=${N}: ${n} occurrences, ${ms.toFixed(1)}ms`);
      expect(ms).toBeLessThan(500);
    });
  }

  it("daily event started 4 years ago still shows today", () => {
    const occ = expandEventOccurrences(ev(1, "FREQ=DAILY", "2022-01-05T09:00:00"), "2026-12-14", "2026-12-14");
    expect(occ).toHaveLength(1);
  });

  it("parses a 1000-event ics feed", () => {
    const body = Array.from({ length: 1000 }, (_, i) =>
      `BEGIN:VEVENT\r\nUID:u${i}\r\nDTSTART:20261214T150000Z\r\nDTEND:20261214T160000Z\r\nSUMMARY:E${i}\r\nEND:VEVENT`).join("\r\n");
    const t = performance.now();
    const r = parseIcs(`BEGIN:VCALENDAR\r\n${body}\r\nEND:VCALENDAR`);
    console.log(`parse 1000: ${(performance.now() - t).toFixed(1)}ms`);
    expect(r.items).toHaveLength(1000);
  });
});
