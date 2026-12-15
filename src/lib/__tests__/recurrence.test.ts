import { describe, expect, it } from "vitest";
import { parseIcs, serializeItemsToIcs } from "../ical";
import { expandAllEvents } from "../dates";

const wrap = (body: string) => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\n${body}\r\nEND:VCALENDAR`;
const days = (occs: { dateKey: string }[]) => occs.map((o) => o.dateKey.slice(8)).join(",");

describe("recurring events", () => {
  it("applies EXDATE", () => {
    const { items } = parseIcs(
      wrap(
        "BEGIN:VEVENT\r\nUID:a\r\nDTSTART:20261201T090000\r\nDTEND:20261201T100000\r\nRRULE:FREQ=DAILY\r\nEXDATE:20261212T090000,20261214T090000\r\nSUMMARY:S\r\nEND:VEVENT"
      )
    );
    expect(items[0].exdates).toHaveLength(2);
    expect(days(expandAllEvents(items, "2026-12-10", "2026-12-16"))).toBe("10,11,13,15,16");
  });

  it("applies a moved occurrence (RECURRENCE-ID) from the same series", () => {
    const { items } = parseIcs(
      wrap(
        [
          "BEGIN:VEVENT\r\nUID:a\r\nDTSTART:20261201T090000\r\nDTEND:20261201T100000\r\nRRULE:FREQ=DAILY\r\nSUMMARY:Standup\r\nEND:VEVENT",
          "BEGIN:VEVENT\r\nUID:a\r\nRECURRENCE-ID:20261212T090000\r\nDTSTART:20261213T150000\r\nDTEND:20261213T160000\r\nSUMMARY:Standup (moved)\r\nEND:VEVENT",
        ].join("\r\n")
      )
    );
    expect(items).toHaveLength(2);
    expect(items[1].recurrence_id).toBeTruthy();

    const occs = expandAllEvents(items, "2026-12-11", "2026-12-14");
    // 12th is gone from its original slot; 13th has both the regular and the moved one
    expect(days(occs).split(",").sort().join(",")).toBe("11,13,13,14");
    expect(occs.filter((o) => o.item.summary.includes("moved"))).toHaveLength(1);
  });

  it("drops cancelled overrides and keeps orphan overrides", () => {
    const cancelled = parseIcs(
      wrap(
        "BEGIN:VEVENT\r\nUID:a\r\nDTSTART:20261201T090000\r\nRRULE:FREQ=DAILY\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nUID:a\r\nRECURRENCE-ID:20261212T090000\r\nDTSTART:20261212T090000\r\nSTATUS:CANCELLED\r\nEND:VEVENT"
      )
    ).items;
    expect(days(expandAllEvents(cancelled, "2026-12-11", "2026-12-13"))).toBe("11,13");

    const orphan = parseIcs(
      wrap("BEGIN:VEVENT\r\nUID:z\r\nRECURRENCE-ID:20261212T090000\r\nDTSTART:20261212T100000\r\nDTEND:20261212T110000\r\nEND:VEVENT")
    ).items;
    expect(days(expandAllEvents(orphan, "2026-12-12", "2026-12-12"))).toBe("12");
  });

  it("round-trips EXDATE and RECURRENCE-ID through serialization", () => {
    const src = parseIcs(
      wrap(
        "BEGIN:VEVENT\r\nUID:a\r\nDTSTART:20261201T090000Z\r\nDTEND:20261201T100000Z\r\nRRULE:FREQ=DAILY\r\nEXDATE:20261205T090000Z\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nUID:a\r\nRECURRENCE-ID:20261212T090000Z\r\nDTSTART:20261212T120000Z\r\nDTEND:20261212T130000Z\r\nEND:VEVENT"
      )
    ).items;
    const back = parseIcs(serializeItemsToIcs(src)).items;
    expect(back).toHaveLength(2);
    expect(back[0].exdates).toEqual(src[0].exdates);
    expect(back[1].recurrence_id).toBe(src[1].recurrence_id);
  });
});

describe("time zones", () => {
  it("converts TZID times to the correct instant (incl. DST)", () => {
    const { items } = parseIcs(
      wrap(
        "BEGIN:VEVENT\r\nUID:w\r\nDTSTART;TZID=America/New_York:20261214T090000\r\nDTEND;TZID=America/New_York:20261214T100000\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nUID:s\r\nDTSTART;TZID=America/New_York:20260714T090000\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nUID:k\r\nDTSTART;TZID=Asia/Kolkata:20261214T090000\r\nEND:VEVENT"
      )
    );
    expect(items[0].dtstart).toBe("2026-12-14T14:00:00Z"); // EST = UTC-5
    expect(items[0].dtend).toBe("2026-12-14T15:00:00Z");
    expect(items[1].dtstart).toBe("2026-07-14T13:00:00Z"); // EDT = UTC-4
    expect(items[2].dtstart).toBe("2026-12-14T03:30:00Z"); // IST = UTC+5:30
  });

  it("falls back to floating time for unknown TZIDs", () => {
    const { items } = parseIcs(
      wrap("BEGIN:VEVENT\r\nUID:u\r\nDTSTART;TZID=Not/AZone:20261214T090000\r\nEND:VEVENT")
    );
    expect(items[0].dtstart).toBe("2026-12-14T09:00:00");
  });
});
