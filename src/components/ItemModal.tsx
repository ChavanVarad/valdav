import React, { useEffect, useState } from "react";
import {
  BookOpen,
  Calendar as CalendarIcon,
  CheckSquare,
  ExternalLink,
  MapPin,
  Repeat,
  Trash2,
  X,
} from "lucide-react";
import type { CalItem, ComponentKind } from "../types";
import {
  DEFAULT_CALENDAR_ID,
  addDays,
  formatHumanDate,
  pad2,
  toLocalDateTimeInput,
  todayKey,
} from "../lib/dates";
import { useValdav } from "../store/useValdavStore";
import { errorText } from "../lib/errors";

interface ItemModalProps {
  open: boolean;
  initialKind?: ComponentKind;
  initialDateKey?: string;
  editItem?: CalItem | null;
  onClose: () => void;
  onOpenInNotes?: (item: CalItem) => void;
}

const RRULE_PRESETS = [
  { label: "Does not repeat", value: "" },
  { label: "Daily", value: "FREQ=DAILY" },
  { label: "Weekly", value: "FREQ=WEEKLY" },
  { label: "Weekdays (Mon–Fri)", value: "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR" },
  { label: "Monthly", value: "FREQ=MONTHLY" },
  { label: "Yearly", value: "FREQ=YEARLY" },
];

export function ItemModal({
  open,
  initialKind = "VEVENT",
  initialDateKey,
  editItem,
  onClose,
  onOpenInNotes,
}: ItemModalProps) {
  const { calendars, resolveTargetCalendarId, pickableCalendars, saveItem, deleteItem, moveItem } =
    useValdav();
  const isEditing = Boolean(editItem && !editItem._virtual);
  const calendar = editItem
    ? calendars.find((c) => c.id === editItem.calendar_id)
    : undefined;
  const isReadOnly = Boolean(calendar?.read_only);

  const [kind, setKind] = useState<ComponentKind>(editItem?.kind ?? initialKind);
  const [calendarId, setCalendarId] = useState<string>(DEFAULT_CALENDAR_ID);
  const [summary, setSummary] = useState("");
  const [description, setDescription] = useState("");
  const [location, setLocation] = useState("");
  const [allDay, setAllDay] = useState(false);
  const [startDate, setStartDate] = useState(todayKey());
  const [startDateTime, setStartDateTime] = useState("");
  const [endDate, setEndDate] = useState(todayKey());
  const [endDateTime, setEndDateTime] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [priority, setPriority] = useState(0);
  const [status, setStatus] = useState("NEEDS-ACTION");
  const [percentComplete, setPercentComplete] = useState(0);
  const [rrule, setRrule] = useState("");
  const [categoriesText, setCategoriesText] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const baseDate = initialDateKey || todayKey();
    const nowHour = new Date().getHours();
    const nextHour = Math.min(23, nowHour + 1);
    const defaultStartDt = `${baseDate}T${pad2(nowHour)}:00`;
    const defaultEndDt = `${baseDate}T${pad2(nextHour)}:00`;

    if (editItem) {
      setKind(editItem.kind);
      setCalendarId(editItem.calendar_id);
      setSummary(editItem.summary);
      setDescription(editItem.description);
      setLocation(editItem.location ?? "");
      setAllDay(editItem.all_day);
      setStartDate(
        editItem.journal_date ||
          editItem.dtstart?.slice(0, 10) ||
          baseDate
      );
      setStartDateTime(toLocalDateTimeInput(editItem.dtstart) || defaultStartDt);
      if (editItem.all_day && editItem.dtend) {
        // RFC 5545 exclusive end date -> inclusive display end date
        const inclEnd = addDays(editItem.dtend.slice(0, 10), -1);
        setEndDate(inclEnd >= (editItem.dtstart?.slice(0, 10) ?? baseDate) ? inclEnd : baseDate);
      } else {
        setEndDate(editItem.dtend?.slice(0, 10) || baseDate);
      }
      setEndDateTime(toLocalDateTimeInput(editItem.dtend) || defaultEndDt);
      setDueDate(editItem.due ? editItem.due.slice(0, 10) : "");
      setPriority(editItem.priority);
      setStatus(
        editItem.status ||
          (editItem.kind === "VTODO"
            ? "NEEDS-ACTION"
            : editItem.kind === "VEVENT"
              ? "CONFIRMED"
              : "DRAFT")
      );
      setPercentComplete(editItem.percent_complete);
      setRrule(editItem.rrule ?? "");
      setCategoriesText(editItem.categories.join(", "));
    } else {
      setKind(initialKind);
      setCalendarId(resolveTargetCalendarId(initialKind));
      setSummary("");
      setDescription("");
      setLocation("");
      setAllDay(false);
      setStartDate(baseDate);
      setStartDateTime(defaultStartDt);
      setEndDate(baseDate);
      setEndDateTime(defaultEndDt);
      setDueDate(initialKind === "VTODO" ? baseDate : "");
      setPriority(0);
      setStatus(
        initialKind === "VTODO"
          ? "NEEDS-ACTION"
          : initialKind === "VEVENT"
            ? "CONFIRMED"
            : "DRAFT"
      );
      setPercentComplete(0);
      setRrule("");
      setCategoriesText("");
    }
  }, [open, editItem, initialKind, initialDateKey]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnly) return;
    setSaving(true);
    setSaveError(null);
    try {
      const nowIso = new Date().toISOString();
      const categories = categoriesText
        .split(",")
        .map((c) => c.trim())
        .filter(Boolean);

      const uid =
        editItem?.uid ||
        `${kind.toLowerCase()}-${crypto.randomUUID()}@valdav.local`;

      let dtstart: string | null = null;
      let dtend: string | null = null;
      let due: string | null = null;
      let journalDate: string | null = null;

      if (kind === "VEVENT") {
        if (allDay) {
          dtstart = startDate;
          // RFC 5545 exclusive end date
          dtend = addDays(endDate >= startDate ? endDate : startDate, 1);
        } else {
          dtstart = startDateTime ? `${startDateTime}:00` : `${startDate}T09:00:00`;
          dtend = endDateTime ? `${endDateTime}:00` : `${startDate}T10:00:00`;
        }
      } else if (kind === "VTODO") {
        due = dueDate || null;
        dtstart = editItem?.dtstart ?? null;
      } else if (kind === "VJOURNAL") {
        journalDate = startDate;
        dtstart = startDate;
      }

      const item: CalItem = {
        uid,
        calendar_id: editItem?.calendar_id || calendarId || resolveTargetCalendarId(kind),
        kind,
        summary:
          summary.trim() ||
          (kind === "VJOURNAL" ? formatHumanDate(startDate) : "(Untitled)"),
        description,
        location: location.trim() || null,
        dtstart,
        dtend,
        due,
        all_day: kind === "VJOURNAL" ? true : kind === "VEVENT" ? allDay : Boolean(due && due.length === 10),
        status:
          kind === "VTODO"
            ? status
            : kind === "VEVENT"
              ? "CONFIRMED"
              : status || "DRAFT",
        priority,
        percent_complete:
          kind === "VTODO"
            ? status === "COMPLETED"
              ? 100
              : percentComplete
            : 0,
        completed_at:
          kind === "VTODO" && status === "COMPLETED"
            ? editItem?.completed_at || nowIso
            : null,
        categories,
        rrule: rrule.trim() || null,
        is_daily_default: editItem?.is_daily_default ?? false,
        journal_date: journalDate,
        raw_ical: editItem?.raw_ical ?? null,
        etag: editItem?.etag ?? null,
        href: editItem?.href ?? null,
        sync_status: editItem?.sync_status ?? "local",
        created_at: editItem?.created_at || nowIso,
        updated_at: nowIso,
      };

      const saved = await saveItem(item);
      if (isEditing && editItem && calendarId && calendarId !== editItem.calendar_id) {
        await moveItem(saved.uid, calendarId);
      }
      onClose();
      if (kind === "VJOURNAL" && !isEditing && onOpenInNotes) {
        onOpenInNotes(saved);
      }
    } catch (err) {
      setSaveError(errorText(err, "Could not save."));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!editItem || isReadOnly) return;
    await deleteItem(editItem.uid);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-stretch justify-center bg-black/50 sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        className="flex h-[100dvh] w-full flex-col overflow-hidden pt-safe sm:h-auto sm:max-h-[90vh] sm:rounded-2xl border border-border bg-surface shadow-2xl sm:max-w-lg sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-border px-5 py-3.5">
          <div className="flex items-center gap-2">
            <h2 className="text-base font-semibold text-ink">
              {isReadOnly
                ? "External Event"
                : isEditing
                  ? `Edit ${kind === "VEVENT" ? "Event" : kind === "VTODO" ? "Task" : "Journal"}`
                  : "New Item"}
            </h2>
            {calendar && calendar.source_type !== "local" && (
              <span
                className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium text-white"
                style={{ backgroundColor: calendar.color }}
              >
                {calendar.name}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-3 sm:p-1.5 text-ink-muted hover:bg-surface-hover hover:text-ink"
            aria-label="Close"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Component Kind Switcher (Create mode only) */}
        {!isEditing && (
          <div className="grid grid-cols-3 gap-1.5 border-b border-border bg-surface-2/60 p-2">
            {(
              [
                { k: "VEVENT", label: "Event", icon: CalendarIcon, activeCls: "bg-event text-white" },
                { k: "VTODO", label: "Task", icon: CheckSquare, activeCls: "bg-todo text-white" },
                { k: "VJOURNAL", label: "Journal", icon: BookOpen, activeCls: "bg-journal text-white" },
              ] as const
            ).map(({ k, label, icon: Icon, activeCls }) => (
              <button
                key={k}
                type="button"
                onClick={() => {
                  setKind(k);
                  setCalendarId(resolveTargetCalendarId(k));
                  if (k === "VTODO" && !dueDate) setDueDate(startDate);
                }}
                className={`flex items-center justify-center gap-1.5 rounded-lg py-3 text-sm font-medium transition sm:py-2 sm:text-xs ${
                  kind === k
                    ? `${activeCls} shadow-sm`
                    : "text-ink-muted hover:bg-surface-hover hover:text-ink"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {label}
              </button>
            ))}
          </div>
        )}

        {/* Form */}
        <form onSubmit={handleSubmit} className="flex-1 space-y-4 overflow-y-auto p-5">
          {isReadOnly && (
            <div className="rounded-lg border border-border bg-surface-2 px-3 py-2 text-xs text-ink-muted">
              Synced from <strong>{calendar?.name}</strong> (read-only .ics feed). You can still check it off in Agenda & Calendar views.
            </div>
          )}

          <div>
            <label className="mb-1.5 block text-sm font-medium sm:text-xs text-ink-muted">
              Title
            </label>
            <input
              type="text"
              required
              disabled={isReadOnly}
              autoFocus={!isReadOnly}
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              placeholder={
                kind === "VEVENT"
                  ? "Event title..."
                  : kind === "VTODO"
                    ? "What needs to be done?"
                    : "Note or journal title..."
              }
              className="w-full rounded-lg border border-border bg-bg px-3.5 py-3 text-base sm:px-3 sm:py-2 sm:text-sm text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none disabled:opacity-70"
            />
          </div>

          {!isReadOnly &&
            (() => {
              const options = pickableCalendars(kind, editItem?.calendar_id);
              if (options.length <= 1) return null;
              return (
                <div>
                  <label className="mb-1.5 block text-sm font-medium text-ink-muted sm:text-xs">
                    Calendar{isEditing ? " (change to move)" : ""}
                  </label>
                  <select
                    value={calendarId}
                    onChange={(e) => setCalendarId(e.target.value)}
                    className="w-full rounded-lg border border-border bg-bg px-3.5 py-3 text-base text-ink focus:border-accent focus:outline-none sm:px-3 sm:py-2 sm:text-sm"
                  >
                    {options.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({c.source_type === "caldav" ? "Server" : "This device"})
                      </option>
                    ))}
                  </select>
                </div>
              );
            })()}

          {/* VEVENT fields */}
          {kind === "VEVENT" && (
            <>
              <label className="flex items-center gap-2 text-xs font-medium text-ink-muted">
                <input
                  type="checkbox"
                  disabled={isReadOnly}
                  checked={allDay}
                  onChange={(e) => setAllDay(e.target.checked)}
                  className="h-4 w-4 rounded border-border accent-event"
                />
                All-day event
              </label>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-sm font-medium sm:text-xs text-ink-muted">
                    Starts
                  </label>
                  {allDay ? (
                    <input
                      type="date"
                      disabled={isReadOnly}
                      value={startDate}
                      onChange={(e) => {
                        setStartDate(e.target.value);
                        if (endDate < e.target.value) setEndDate(e.target.value);
                      }}
                      className="w-full rounded-lg border border-border bg-bg px-3.5 py-3 text-base sm:px-3 sm:py-2 sm:text-sm text-ink focus:border-accent focus:outline-none"
                    />
                  ) : (
                    <input
                      type="datetime-local"
                      disabled={isReadOnly}
                      value={startDateTime}
                      onChange={(e) => setStartDateTime(e.target.value)}
                      className="w-full rounded-lg border border-border bg-bg px-3.5 py-3 text-base sm:px-3 sm:py-2 sm:text-sm text-ink focus:border-accent focus:outline-none"
                    />
                  )}
                </div>
                <div>
                  <label className="mb-1.5 block text-sm font-medium sm:text-xs text-ink-muted">
                    Ends
                  </label>
                  {allDay ? (
                    <input
                      type="date"
                      disabled={isReadOnly}
                      value={endDate}
                      onChange={(e) => setEndDate(e.target.value)}
                      className="w-full rounded-lg border border-border bg-bg px-3.5 py-3 text-base sm:px-3 sm:py-2 sm:text-sm text-ink focus:border-accent focus:outline-none"
                    />
                  ) : (
                    <input
                      type="datetime-local"
                      disabled={isReadOnly}
                      value={endDateTime}
                      onChange={(e) => setEndDateTime(e.target.value)}
                      className="w-full rounded-lg border border-border bg-bg px-3.5 py-3 text-base sm:px-3 sm:py-2 sm:text-sm text-ink focus:border-accent focus:outline-none"
                    />
                  )}
                </div>
              </div>

              <div>
                <label className="mb-1 flex items-center gap-1 text-xs font-medium text-ink-muted">
                  <MapPin className="h-3.5 w-3.5" /> Location
                </label>
                <input
                  type="text"
                  disabled={isReadOnly}
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  placeholder="Room, address, or meeting link"
                  className="w-full rounded-lg border border-border bg-bg px-3.5 py-3 text-base sm:px-3 sm:py-2 sm:text-sm text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 flex items-center gap-1 text-xs font-medium text-ink-muted">
                  <Repeat className="h-3.5 w-3.5" /> Repeat (RRULE)
                </label>
                <select
                  disabled={isReadOnly}
                  value={
                    RRULE_PRESETS.some((p) => p.value === rrule) ? rrule : "__custom__"
                  }
                  onChange={(e) => {
                    if (e.target.value !== "__custom__") setRrule(e.target.value);
                  }}
                  className="w-full rounded-lg border border-border bg-bg px-3.5 py-3 text-base sm:px-3 sm:py-2 sm:text-sm text-ink focus:border-accent focus:outline-none"
                >
                  {RRULE_PRESETS.map((p) => (
                    <option key={p.label} value={p.value}>
                      {p.label}
                    </option>
                  ))}
                  {!RRULE_PRESETS.some((p) => p.value === rrule) && (
                    <option value="__custom__">{rrule}</option>
                  )}
                </select>
              </div>
            </>
          )}

          {/* VTODO fields */}
          {kind === "VTODO" && (
            <>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1.5 block text-sm font-medium sm:text-xs text-ink-muted">
                    Due date
                  </label>
                  <input
                    type="date"
                    disabled={isReadOnly}
                    value={dueDate}
                    onChange={(e) => setDueDate(e.target.value)}
                    className="w-full rounded-lg border border-border bg-bg px-3.5 py-3 text-base sm:px-3 sm:py-2 sm:text-sm text-ink focus:border-accent focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-sm font-medium sm:text-xs text-ink-muted">
                    Priority
                  </label>
                  <select
                    disabled={isReadOnly}
                    value={priority}
                    onChange={(e) => setPriority(Number(e.target.value))}
                    className="w-full rounded-lg border border-border bg-bg px-3.5 py-3 text-base sm:px-3 sm:py-2 sm:text-sm text-ink focus:border-accent focus:outline-none"
                  >
                    <option value={0}>None</option>
                    <option value={1}>High (1)</option>
                    <option value={5}>Medium (5)</option>
                    <option value={9}>Low (9)</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1.5 block text-sm font-medium sm:text-xs text-ink-muted">
                    Status
                  </label>
                  <select
                    disabled={isReadOnly}
                    value={status}
                    onChange={(e) => {
                      setStatus(e.target.value);
                      if (e.target.value === "COMPLETED") setPercentComplete(100);
                      if (e.target.value === "NEEDS-ACTION") setPercentComplete(0);
                    }}
                    className="w-full rounded-lg border border-border bg-bg px-3.5 py-3 text-base sm:px-3 sm:py-2 sm:text-sm text-ink focus:border-accent focus:outline-none"
                  >
                    <option value="NEEDS-ACTION">Needs Action</option>
                    <option value="IN-PROCESS">In Process</option>
                    <option value="COMPLETED">Completed</option>
                    <option value="CANCELLED">Cancelled</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1.5 block text-sm font-medium sm:text-xs text-ink-muted">
                    Progress ({percentComplete}%)
                  </label>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={5}
                    disabled={isReadOnly}
                    value={percentComplete}
                    onChange={(e) => setPercentComplete(Number(e.target.value))}
                    className="mt-2 w-full accent-todo"
                  />
                </div>
              </div>
            </>
          )}

          {/* VJOURNAL fields */}
          {kind === "VJOURNAL" && (
            <div>
              <label className="mb-1.5 block text-sm font-medium sm:text-xs text-ink-muted">
                Journal Date
              </label>
              <input
                type="date"
                disabled={isReadOnly || Boolean(editItem?.is_daily_default)}
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="w-full rounded-lg border border-border bg-bg px-3.5 py-3 text-base sm:px-3 sm:py-2 sm:text-sm text-ink focus:border-accent focus:outline-none disabled:opacity-60"
              />
              {!isEditing && (
                <p className="mt-1 text-[11px] text-ink-faint">
                  Creates an additional VJOURNAL note for this day. The day&apos;s default journal stays separate.
                </p>
              )}
            </div>
          )}

          {/* Categories */}
          <div>
            <label className="mb-1.5 block text-sm font-medium sm:text-xs text-ink-muted">
              Tags / Categories (comma-separated)
            </label>
            <input
              type="text"
              disabled={isReadOnly}
              value={categoriesText}
              onChange={(e) => setCategoriesText(e.target.value)}
              placeholder="work, personal, errands"
              className="w-full rounded-lg border border-border bg-bg px-3.5 py-3 text-base sm:px-3 sm:py-2 sm:text-sm text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none"
            />
          </div>

          {/* Description */}
          <div>
            <label className="mb-1.5 block text-sm font-medium sm:text-xs text-ink-muted">
              {kind === "VJOURNAL" ? "Markdown Content" : "Notes / Description"}
            </label>
            <textarea
              rows={kind === "VJOURNAL" ? 5 : 3}
              disabled={isReadOnly}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={
                kind === "VJOURNAL"
                  ? "Write in Markdown..."
                  : "Optional details..."
              }
              className="w-full resize-y rounded-lg border border-border bg-bg px-3.5 py-3 text-base sm:px-3 sm:py-2 sm:text-sm text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none"
            />
          </div>

          {saveError && (
            <p className="rounded-lg bg-danger-soft px-3 py-2 text-sm whitespace-pre-line text-danger">
              {saveError}
            </p>
          )}

          {/* Footer actions */}
          <div className="sticky bottom-0 z-10 -mx-5 -mb-5 flex items-center justify-between gap-2 border-t border-border bg-surface px-5 py-3 pb-[max(env(safe-area-inset-bottom),0.75rem)]">
            <div className="flex items-center gap-2">
              {isEditing && !isReadOnly && (
                <button
                  type="button"
                  onClick={handleDelete}
                  className="inline-flex items-center gap-1.5 rounded-lg px-4 py-3 text-base font-medium sm:px-3 sm:py-2 sm:text-xs text-danger hover:bg-danger-soft"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Delete
                </button>
              )}
              {isEditing && editItem?.kind === "VJOURNAL" && onOpenInNotes && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenInNotes(editItem);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg px-4 py-3 text-base font-medium sm:px-3 sm:py-2 sm:text-xs text-journal hover:bg-journal-soft"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  Open in Notes
                </button>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-border px-4 py-3 text-base font-medium sm:px-3.5 sm:py-2 sm:text-xs text-ink-muted hover:bg-surface-hover hover:text-ink"
              >
                {isReadOnly ? "Close" : "Cancel"}
              </button>
              {!isReadOnly && (
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-lg bg-accent px-5 py-3 text-base font-semibold sm:px-4 sm:py-2 sm:text-xs text-white shadow-sm hover:opacity-90 disabled:opacity-50"
                >
                  {saving ? "Saving..." : isEditing ? "Save Changes" : "Create"}
                </button>
              )}
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
