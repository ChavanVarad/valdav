import type { CalItem, ComponentKind } from "../types";
import { DEFAULT_CALENDAR_ID, pad2, parseIsoDateTime, toDateKey } from "./dates";

export interface ParsedIcsResult {
  calendarName: string | null;
  items: CalItem[];
}

function unfoldLines(input: string): string[] {
  const normalized = input.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const rawLines = normalized.split("\n");
  const unfolded: string[] = [];
  for (const line of rawLines) {
    if ((line.startsWith(" ") || line.startsWith("\t")) && unfolded.length > 0) {
      unfolded[unfolded.length - 1] += line.slice(1);
    } else if (line.trim().length > 0) {
      unfolded.push(line);
    }
  }
  return unfolded;
}

function unescapeIcalText(value: string): string {
  return value
    .replace(/\\n/gi, "\n")
    .replace(/\\,/g, ",")
    .replace(/\\;/g, ";")
    .replace(/\\\\/g, "\\");
}

function escapeIcalText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(/\n/g, "\\n")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,");
}

function foldLine(line: string): string {
  // RFC 5545 75-octet fold (approximate by code units for simplicity & cleanliness)
  if (line.length <= 75) return line;
  const out: string[] = [];
  let idx = 0;
  let first = true;
  while (idx < line.length) {
    const chunkLen = first ? 75 : 74;
    const chunk = line.slice(idx, idx + chunkLen);
    out.push(first ? chunk : ` ${chunk}`);
    idx += chunkLen;
    first = false;
  }
  return out.join("\r\n");
}

interface IcalProperty {
  name: string;
  params: Record<string, string>;
  value: string;
}

function parseProperty(line: string): IcalProperty | null {
  // Split at the first unquoted colon
  let inQuotes = false;
  let colonIndex = -1;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') inQuotes = !inQuotes;
    else if (ch === ":" && !inQuotes) {
      colonIndex = i;
      break;
    }
  }
  if (colonIndex === -1) return null;

  const left = line.slice(0, colonIndex);
  const value = line.slice(colonIndex + 1);
  const parts = left.split(";");
  const name = parts[0].trim().toUpperCase();
  const params: Record<string, string> = {};
  for (let i = 1; i < parts.length; i++) {
    const eq = parts[i].indexOf("=");
    if (eq !== -1) {
      const pk = parts[i].slice(0, eq).trim().toUpperCase();
      const pv = parts[i].slice(eq + 1).trim().replace(/^"|"$/g, "");
      params[pk] = pv;
    }
  }
  return { name, params, value };
}

/**
 * Parses RFC 5545 DATE or DATE-TIME into ISO string.
 * Supports:
 * - YYYYMMDD -> { iso: 'YYYY-MM-DD', allDay: true }
 * - YYYYMMDDTHHMMSSZ -> { iso: 'YYYY-MM-DDTHH:mm:ssZ', allDay: false }
 * - YYYYMMDDTHHMMSS (floating or TZID) -> { iso: 'YYYY-MM-DDTHH:mm:ss', allDay: false }
 */
function zonedToUtcIso(
  y: number, mo: number, d: number, h: number, mi: number, sec: number, tz: string
): string | null {
  try {
    const dtf = new Intl.DateTimeFormat("en-US", {
      timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit",
      day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
    });
    const offsetAt = (t: number) => {
      const parts: Record<string, string> = {};
      for (const p of dtf.formatToParts(new Date(t))) parts[p.type] = p.value;
      return Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second) - t;
    };
    const wall = Date.UTC(y, mo - 1, d, h, mi, sec);
    let t = wall - offsetAt(wall);
    t = wall - offsetAt(t);
    return new Date(t).toISOString().replace(/\.\d{3}Z$/, "Z");
  } catch {
    return null; // unknown timezone name -> caller falls back to floating time
  }
}

function parseIcalDate(
  prop: IcalProperty | undefined
): { iso: string; allDay: boolean } | null {
  if (!prop) return null;
  const v = prop.value.trim();
  const isDateParam = prop.params.VALUE?.toUpperCase() === "DATE";

  const dateOnly = v.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (dateOnly || (isDateParam && v.length >= 8)) {
    const m = v.match(/^(\d{4})(\d{2})(\d{2})/);
    if (!m) return null;
    return { iso: `${m[1]}-${m[2]}-${m[3]}`, allDay: true };
  }

  const dt = v.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z)?$/);
  if (dt) {
    const [, y, mo, da, h, mi, s, z] = dt;
    if (z === "Z") {
      return { iso: `${y}-${mo}-${da}T${h}:${mi}:${s}Z`, allDay: false };
    }
    const tzid = prop.params.TZID;
    if (tzid) {
      const utc = zonedToUtcIso(+y, +mo, +da, +h, +mi, +s, tzid);
      if (utc) return { iso: utc, allDay: false };
    }
    // Floating time (or unknown TZID): treat as local wall time
    return { iso: `${y}-${mo}-${da}T${h}:${mi}:${s}`, allDay: false };
  }

  return null;
}

function parseDurationMs(duration: string): number | null {
  const m = duration.trim().match(/^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/i);
  if (!m) return null;
  const sign = m[1] === "-" ? -1 : 1;
  const weeks = parseInt(m[2] || "0", 10);
  const days = parseInt(m[3] || "0", 10);
  const hours = parseInt(m[4] || "0", 10);
  const minutes = parseInt(m[5] || "0", 10);
  const seconds = parseInt(m[6] || "0", 10);
  const totalSec =
    weeks * 7 * 86400 + days * 86400 + hours * 3600 + minutes * 60 + seconds;
  return sign * totalSec * 1000;
}

function formatIcalDateTimeUtc(iso: string): string {
  const d = parseIsoDateTime(iso);
  if (!d) return "";
  return (
    `${d.getUTCFullYear()}${pad2(d.getUTCMonth() + 1)}${pad2(d.getUTCDate())}` +
    `T${pad2(d.getUTCHours())}${pad2(d.getUTCMinutes())}${pad2(d.getUTCSeconds())}Z`
  );
}

function formatIcalDateOnly(iso: string): string {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}${m[2]}${m[3]}`;
  const d = parseIsoDateTime(iso);
  if (!d) return "";
  return toDateKey(d).replace(/-/g, "");
}

/**
 * Parses an RFC 5545 VCALENDAR text (including Google Calendar secret .ics feeds)
 * into CalItem records.
 */
export function parseIcs(
  icsText: string,
  calendarId = DEFAULT_CALENDAR_ID
): ParsedIcsResult {
  const lines = unfoldLines(icsText);
  let calendarName: string | null = null;
  const items: CalItem[] = [];

  let currentKind: ComponentKind | null = null;
  let currentProps: IcalProperty[] = [];
  let currentRawLines: string[] = [];
  let nestedDepth = 0; // Ignore VALARM / STANDARD / DAYLIGHT subcomponents

  const flushComponent = () => {
    if (!currentKind) return;
    const findProp = (name: string) => currentProps.find((p) => p.name === name);
    const findAllProps = (name: string) => currentProps.filter((p) => p.name === name);

    const uid =
      findProp("UID")?.value.trim() ||
      `${currentKind.toLowerCase()}-${crypto.randomUUID()}@valdav.local`;
    const summary = unescapeIcalText(findProp("SUMMARY")?.value ?? "");
    const description = unescapeIcalText(findProp("DESCRIPTION")?.value ?? "");
    const locationRaw = findProp("LOCATION")?.value;
    const location = locationRaw ? unescapeIcalText(locationRaw) : null;

    const dtstartParsed = parseIcalDate(findProp("DTSTART"));
    let dtendParsed = parseIcalDate(findProp("DTEND"));
    const dueParsed = parseIcalDate(findProp("DUE"));
    const completedParsed = parseIcalDate(findProp("COMPLETED"));

    const allDay = dtstartParsed?.allDay ?? dueParsed?.allDay ?? false;

    // Support DURATION fallback when DTEND is absent on VEVENT
    if (!dtendParsed && dtstartParsed && currentKind === "VEVENT") {
      const durProp = findProp("DURATION");
      if (durProp) {
        const durMs = parseDurationMs(durProp.value);
        const startDate = parseIsoDateTime(dtstartParsed.iso);
        if (durMs !== null && startDate) {
          const endDate = new Date(startDate.getTime() + durMs);
          dtendParsed = {
            iso: allDay ? toDateKey(endDate) : endDate.toISOString(),
            allDay,
          };
        }
      }
    }

    const status = findProp("STATUS")?.value.trim().toUpperCase() || null;
    const priority = parseInt(findProp("PRIORITY")?.value ?? "0", 10) || 0;
    const percentComplete =
      parseInt(findProp("PERCENT-COMPLETE")?.value ?? "0", 10) || 0;
    const rrule = findProp("RRULE")?.value.trim() || null;

    const exdates: string[] = [];
    for (const p of findAllProps("EXDATE")) {
      for (const v of p.value.split(",")) {
        const r = parseIcalDate({ ...p, value: v.trim() });
        if (r) exdates.push(r.iso);
      }
    }
    const recurrenceId = parseIcalDate(findProp("RECURRENCE-ID"))?.iso ?? null;

    const categories: string[] = [];
    for (const cp of findAllProps("CATEGORIES")) {
      for (const cat of cp.value.split(",")) {
        const trimmed = unescapeIcalText(cat.trim());
        if (trimmed && !categories.includes(trimmed)) categories.push(trimmed);
      }
    }

    const dailyFlag = findProp("X-VALDAV-DAILY")?.value.trim().toUpperCase() === "TRUE";
    const journalDate =
      currentKind === "VJOURNAL"
        ? dtstartParsed
          ? dtstartParsed.iso.slice(0, 10)
          : todayDateFallback()
        : null;

    const nowIso = new Date().toISOString();
    const createdParsed = parseIcalDate(findProp("CREATED"));
    const modifiedParsed = parseIcalDate(findProp("LAST-MODIFIED") ?? findProp("DTSTAMP"));

    const rawIcal = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//Valdav//Valdav App//EN",
      ...currentRawLines,
      "END:VCALENDAR",
    ].join("\r\n");

    items.push({
      uid,
      calendar_id: calendarId,
      kind: currentKind,
      summary: summary || (currentKind === "VJOURNAL" ? journalDate || "Untitled Note" : "(No title)"),
      description,
      location,
      dtstart: dtstartParsed?.iso ?? null,
      dtend: dtendParsed?.iso ?? null,
      due: dueParsed?.iso ?? null,
      all_day: allDay,
      status:
        status ||
        (currentKind === "VTODO"
          ? "NEEDS-ACTION"
          : currentKind === "VEVENT"
            ? "CONFIRMED"
            : "DRAFT"),
      priority,
      percent_complete: status === "COMPLETED" ? 100 : percentComplete,
      completed_at: completedParsed?.iso ?? null,
      categories,
      rrule,
      recurrence_id: recurrenceId,
      exdates,
      is_daily_default:
        currentKind === "VJOURNAL" &&
        (dailyFlag || uid.startsWith("daily-")),
      journal_date: journalDate,
      raw_ical: rawIcal,
      etag: null,
      href: null,
      sync_status: "local",
      created_at: createdParsed?.iso ?? nowIso,
      updated_at: modifiedParsed?.iso ?? nowIso,
    });
  };

  for (const line of lines) {
    const upper = line.toUpperCase();
    if (!currentKind) {
      if (upper === "BEGIN:VEVENT") {
        currentKind = "VEVENT";
        currentProps = [];
        currentRawLines = [line];
        nestedDepth = 0;
        continue;
      }
      if (upper === "BEGIN:VTODO") {
        currentKind = "VTODO";
        currentProps = [];
        currentRawLines = [line];
        nestedDepth = 0;
        continue;
      }
      if (upper === "BEGIN:VJOURNAL") {
        currentKind = "VJOURNAL";
        currentProps = [];
        currentRawLines = [line];
        nestedDepth = 0;
        continue;
      }
      const prop = parseProperty(line);
      if (prop && prop.name === "X-WR-CALNAME" && !calendarName) {
        calendarName = unescapeIcalText(prop.value.trim());
      }
      continue;
    }

    currentRawLines.push(line);

    if (upper.startsWith("BEGIN:")) {
      nestedDepth++;
      continue;
    }

    if (upper === `END:${currentKind}` && nestedDepth === 0) {
      flushComponent();
      currentKind = null;
      currentProps = [];
      currentRawLines = [];
      continue;
    }

    if (upper.startsWith("END:") && nestedDepth > 0) {
      nestedDepth--;
      continue;
    }

    if (nestedDepth === 0) {
      const prop = parseProperty(line);
      if (prop) currentProps.push(prop);
    }
  }

  return { calendarName, items };
}

function todayDateFallback(): string {
  return toDateKey(new Date());
}

export function serializeItemToComponent(item: CalItem): string {
  const lines: string[] = [];
  lines.push(`BEGIN:${item.kind}`);
  lines.push(`UID:${item.uid}`);
  lines.push(`DTSTAMP:${formatIcalDateTimeUtc(item.updated_at || new Date().toISOString())}`);
  if (item.created_at) {
    lines.push(`CREATED:${formatIcalDateTimeUtc(item.created_at)}`);
  }
  if (item.updated_at) {
    lines.push(`LAST-MODIFIED:${formatIcalDateTimeUtc(item.updated_at)}`);
  }
  if (item.summary) {
    lines.push(`SUMMARY:${escapeIcalText(item.summary)}`);
  }
  if (item.description) {
    lines.push(`DESCRIPTION:${escapeIcalText(item.description)}`);
  }
  if (item.location) {
    lines.push(`LOCATION:${escapeIcalText(item.location)}`);
  }

  if (item.dtstart) {
    if (item.all_day || item.kind === "VJOURNAL") {
      lines.push(`DTSTART;VALUE=DATE:${formatIcalDateOnly(item.dtstart)}`);
    } else {
      lines.push(`DTSTART:${formatIcalDateTimeUtc(item.dtstart)}`);
    }
  } else if (item.kind === "VJOURNAL" && item.journal_date) {
    lines.push(`DTSTART;VALUE=DATE:${formatIcalDateOnly(item.journal_date)}`);
  }

  if (item.dtend && item.kind === "VEVENT") {
    if (item.all_day) {
      lines.push(`DTEND;VALUE=DATE:${formatIcalDateOnly(item.dtend)}`);
    } else {
      lines.push(`DTEND:${formatIcalDateTimeUtc(item.dtend)}`);
    }
  }

  if (item.due && item.kind === "VTODO") {
    if (/^\d{4}-\d{2}-\d{2}$/.test(item.due)) {
      lines.push(`DUE;VALUE=DATE:${formatIcalDateOnly(item.due)}`);
    } else {
      lines.push(`DUE:${formatIcalDateTimeUtc(item.due)}`);
    }
  }

  if (item.status) {
    lines.push(`STATUS:${item.status}`);
  }
  if (item.priority > 0) {
    lines.push(`PRIORITY:${item.priority}`);
  }
  if (item.kind === "VTODO") {
    lines.push(`PERCENT-COMPLETE:${item.percent_complete}`);
    if (item.completed_at) {
      lines.push(`COMPLETED:${formatIcalDateTimeUtc(item.completed_at)}`);
    }
  }
  if (item.categories.length > 0) {
    lines.push(`CATEGORIES:${item.categories.map(escapeIcalText).join(",")}`);
  }
  if (item.recurrence_id) {
    lines.push(
      item.recurrence_id.length === 10
        ? `RECURRENCE-ID;VALUE=DATE:${formatIcalDateOnly(item.recurrence_id)}`
        : `RECURRENCE-ID:${formatIcalDateTimeUtc(item.recurrence_id)}`
    );
  }
  if (item.exdates && item.exdates.length > 0) {
    const dayOnly = item.exdates.filter((x) => x.length === 10);
    const timed = item.exdates.filter((x) => x.length !== 10);
    if (timed.length) lines.push(`EXDATE:${timed.map(formatIcalDateTimeUtc).join(",")}`);
    if (dayOnly.length) lines.push(`EXDATE;VALUE=DATE:${dayOnly.map(formatIcalDateOnly).join(",")}`);
  }
  if (item.rrule) {
    lines.push(`RRULE:${item.rrule.replace(/^RRULE:/i, "")}`);
  }
  if (item.kind === "VJOURNAL" && item.is_daily_default) {
    lines.push("X-VALDAV-DAILY:TRUE");
  }
  lines.push(`END:${item.kind}`);
  return lines.map(foldLine).join("\r\n");
}

export function serializeItemsToIcs(items: CalItem[], calendarName = "Valdav"): string {
  const header = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Valdav//Local-First Calendar & Journal//EN",
    "CALSCALE:GREGORIAN",
    `X-WR-CALNAME:${escapeIcalText(calendarName)}`,
  ];
  const body = items.map(serializeItemToComponent);
  return [...header, ...body, "END:VCALENDAR", ""].join("\r\n");
}
