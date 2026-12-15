export type ComponentKind = "VEVENT" | "VTODO" | "VJOURNAL";

export type CalendarSourceType = "local" | "ics_feed" | "caldav";

export type SyncStatus = "local" | "dirty" | "synced" | "deleted";

export type EventCheckState = "checked" | "unchecked";

export type NavTab = "agenda" | "calendar" | "tasks" | "notes";

export interface Calendar {
  id: string;
  name: string;
  color: string;
  source_type: CalendarSourceType;
  feed_url: string | null;
  caldav_username: string | null;
  caldav_password: string | null;
  supported_components: ComponentKind[];
  read_only: boolean;
  enabled: boolean;
  ctag: string | null;
  sync_token: string | null;
  last_synced_at: string | null;
  last_error: string | null;
  created_at: string;
  updated_at: string;
}

export interface DiscoveredCaldavCalendar {
  url: string;
  name: string;
  color: string;
  ctag: string | null;
  components: ComponentKind[];
}

export interface CaldavSyncResult {
  calendar: Calendar;
  pushed_count: number;
  pulled_count: number;
  deleted_count: number;
  skipped_count: number;
  skipped_kinds: ComponentKind[];
}

export interface CalItem {
  uid: string;
  calendar_id: string;
  kind: ComponentKind;
  summary: string;
  description: string;
  location: string | null;
  /** ISO date 'YYYY-MM-DD' (when all_day) or local/UTC ISO datetime 'YYYY-MM-DDTHH:mm:ss' / '...Z' */
  dtstart: string | null;
  dtend: string | null;
  due: string | null;
  all_day: boolean;
  /** VTODO: NEEDS-ACTION | IN-PROCESS | COMPLETED | CANCELLED
   *  VEVENT: CONFIRMED | TENTATIVE | CANCELLED
   *  VJOURNAL: DRAFT | FINAL | CANCELLED */
  status: string | null;
  /** RFC 5545 priority: 0 (none), 1-4 (high), 5 (medium), 6-9 (low) */
  priority: number;
  percent_complete: number;
  completed_at: string | null;
  categories: string[];
  rrule: string | null;
  /** Original start of the occurrence this item overrides (RECURRENCE-ID); null for normal/master items */
  recurrence_id?: string | null;
  /** Excluded occurrence starts (EXDATE), ISO date or datetime */
  exdates?: string[];
  /** Marks the default daily VJOURNAL entry for `journal_date` */
  is_daily_default: boolean;
  /** YYYY-MM-DD date key for VJOURNAL */
  journal_date: string | null;
  /** Preserved RFC 5545 VCALENDAR/component text for CalDAV round-trip */
  raw_ical: string | null;
  etag: string | null;
  href: string | null;
  sync_status: SyncStatus;
  created_at: string;
  updated_at: string;
  /** True only in-memory for an unpersisted virtual daily VJOURNAL */
  _virtual?: boolean;
}

export interface EventCheck {
  event_uid: string;
  /** Occurrence date key (YYYY-MM-DD) or start timestamp key */
  occurrence_key: string;
  state: EventCheckState;
  updated_at: string;
}

export interface EventOccurrence {
  item: CalItem;
  /** YYYY-MM-DD date this occurrence appears on */
  dateKey: string;
  /** Unique key per occurrence (dateKey for single-per-day, or dateKey + start time) */
  occurrenceKey: string;
  /** Resolved Date in local timezone for start */
  startDate: Date;
  /** Resolved Date in local timezone for end */
  endDate: Date;
  allDay: boolean;
}

export interface SyncFeedResult {
  calendar: Calendar;
  imported_count: number;
  removed_count: number;
}
