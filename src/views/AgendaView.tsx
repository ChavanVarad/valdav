import { useMemo, useState } from "react";
import {
  BookOpen,
  Calendar as CalendarIcon,
  Check,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Clock,
  MapPin,
  Plus,
  RefreshCw,
} from "lucide-react";
import type { CalItem, ComponentKind } from "../types";
import {
  addDays,
  expandEventOccurrences,
  extractDateKey,
  formatDayHeader,
  formatHumanDate,
  formatTime,
  resolveEventChecked,
  todayKey,
} from "../lib/dates";
import { useValdav } from "../store/useValdavStore";
import { MarkdownPreview } from "../components/MarkdownPreview";

interface AgendaViewProps {
  onCreateItem: (kind: ComponentKind, dateKey: string) => void;
  onEditItem: (item: CalItem) => void;
  onOpenJournal: (item: CalItem) => void;
  onOpenCalendars: () => void;
}

export function AgendaView({
  onCreateItem,
  onEditItem,
  onOpenJournal,
  onOpenCalendars,
}: AgendaViewProps) {
  const {
    calendars,
    items,
    eventChecks,
    syncingIds,
    now,
    toggleTodo,
    toggleEventCheck,
    getJournalsForDate,
    syncAllFeeds,
  } = useValdav();

  const [dateKey, setDateKey] = useState(() => todayKey());
  const [addMenuOpen, setAddMenuOpen] = useState(false);

  const today = todayKey(now);
  const isToday = dateKey === today;

  const enabledCalendarMap = useMemo(() => {
    const map = new Map(calendars.map((c) => [c.id, c]));
    return map;
  }, [calendars]);

  const hasFeeds = useMemo(
    () =>
      calendars.some(
        (c) =>
          (c.source_type === "ics_feed" || c.source_type === "caldav") &&
          c.enabled
      ),
    [calendars]
  );
  const isAnySyncing = Object.values(syncingIds).some(Boolean);

  // VEVENT occurrences for the selected day (includes Google Calendar feeds!)
  const eventOccurrences = useMemo(() => {
    const occs = items
      .filter((item) => {
        if (item.kind !== "VEVENT") return false;
        const cal = enabledCalendarMap.get(item.calendar_id);
        return cal ? cal.enabled : true;
      })
      .flatMap((item) => expandEventOccurrences(item, dateKey, dateKey));

    return occs.sort((a, b) => {
      if (a.allDay !== b.allDay) return a.allDay ? -1 : 1;
      return a.startDate.getTime() - b.startDate.getTime();
    });
  }, [items, enabledCalendarMap, dateKey]);

  // VTODOs for this day (due on dateKey, plus overdue active tasks when viewing today)
  const { dueTodos, overdueTodos } = useMemo(() => {
    const allTodos = items.filter((item) => {
      if (item.kind !== "VTODO") return false;
      const cal = enabledCalendarMap.get(item.calendar_id);
      return cal ? cal.enabled : true;
    });

    const due: CalItem[] = [];
    const overdue: CalItem[] = [];

    for (const todo of allTodos) {
      const dueKey = extractDateKey(todo.due) ?? extractDateKey(todo.dtstart);
      if (dueKey === dateKey) {
        due.push(todo);
      } else if (
        isToday &&
        dueKey &&
        dueKey < today &&
        todo.status !== "COMPLETED" &&
        todo.status !== "CANCELLED"
      ) {
        overdue.push(todo);
      }
    }

    const sortTodos = (list: CalItem[]) =>
      list.sort((a, b) => {
        const aDone = a.status === "COMPLETED" ? 1 : 0;
        const bDone = b.status === "COMPLETED" ? 1 : 0;
        if (aDone !== bDone) return aDone - bDone;
        const ap = a.priority === 0 ? 99 : a.priority;
        const bp = b.priority === 0 ? 99 : b.priority;
        return ap - bp;
      });

    return { dueTodos: sortTodos(due), overdueTodos: sortTodos(overdue) };
  }, [items, enabledCalendarMap, dateKey, isToday, today]);

  // VJOURNALs for this day (default daily journal always pinned first!)
  const journals = useMemo(() => getJournalsForDate(dateKey), [getJournalsForDate, dateKey]);
  const defaultJournal = journals[0];
  const extraJournals = journals.slice(1);

  return (
    <div className="mx-auto flex h-full w-full max-w-4xl flex-col px-4 pt-5 pb-24 sm:px-8 sm:pt-7 sm:pb-10">
      {/* Header */}
      <header className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight text-ink sm:text-3xl">
              {formatDayHeader(dateKey)}
            </h1>
            <div className="flex items-center rounded-lg border border-border bg-surface p-0.5">
              <button
                type="button"
                onClick={() => setDateKey((d) => addDays(d, -1))}
                className="rounded-md p-1 text-ink-muted hover:bg-surface-hover hover:text-ink"
                aria-label="Previous day"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              {!isToday && (
                <button
                  type="button"
                  onClick={() => setDateKey(todayKey())}
                  className="px-2 text-xs font-medium text-accent hover:underline"
                >
                  Today
                </button>
              )}
              <button
                type="button"
                onClick={() => setDateKey((d) => addDays(d, 1))}
                className="rounded-md p-1 text-ink-muted hover:bg-surface-hover hover:text-ink"
                aria-label="Next day"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>
          <p className="mt-0.5 text-sm text-ink-muted">{formatHumanDate(dateKey)}</p>
        </div>

        {/* Actions: Sync + Add Dropdown */}
        <div className="relative flex items-center gap-2">
          {hasFeeds ? (
            <button
              type="button"
              onClick={syncAllFeeds}
              disabled={isAnySyncing}
              title="Refresh subscribed calendars"
              className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-surface px-3 py-2 text-xs font-medium text-ink-muted hover:bg-surface-hover hover:text-ink disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isAnySyncing ? "animate-spin" : ""}`} />
              <span className="hidden sm:inline">Sync</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onOpenCalendars}
              className="hidden items-center gap-1.5 rounded-xl border border-border bg-surface px-3 py-2 text-xs font-medium text-ink-muted hover:bg-surface-hover hover:text-ink sm:inline-flex"
            >
              + Nextcloud / GCal
            </button>
          )}

          <div className="relative">
            <button
              type="button"
              onClick={() => setAddMenuOpen((o) => !o)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-accent px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:opacity-90"
            >
              <Plus className="h-4 w-4" />
              Add
            </button>

            {addMenuOpen && (
              <>
                <div
                  className="fixed inset-0 z-20"
                  onClick={() => setAddMenuOpen(false)}
                />
                <div className="absolute right-0 z-30 mt-2 w-52 overflow-hidden rounded-xl border border-border bg-surface p-1.5 shadow-xl">
                  <button
                    type="button"
                    onClick={() => {
                      setAddMenuOpen(false);
                      onCreateItem("VEVENT", dateKey);
                    }}
                    className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-medium text-ink hover:bg-surface-hover"
                  >
                    <span className="flex h-6 w-6 items-center justify-center rounded-md bg-event-soft text-event">
                      <CalendarIcon className="h-3.5 w-3.5" />
                    </span>
                    <div>
                      <div>Event</div>
                      <div className="text-[10px] text-ink-faint">VEVENT · Schedule</div>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAddMenuOpen(false);
                      onCreateItem("VTODO", dateKey);
                    }}
                    className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-medium text-ink hover:bg-surface-hover"
                  >
                    <span className="flex h-6 w-6 items-center justify-center rounded-md bg-todo-soft text-todo">
                      <CheckSquare className="h-3.5 w-3.5" />
                    </span>
                    <div>
                      <div>Task</div>
                      <div className="text-[10px] text-ink-faint">VTODO · Action item</div>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAddMenuOpen(false);
                      onCreateItem("VJOURNAL", dateKey);
                    }}
                    className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-medium text-ink hover:bg-surface-hover"
                  >
                    <span className="flex h-6 w-6 items-center justify-center rounded-md bg-journal-soft text-journal">
                      <BookOpen className="h-3.5 w-3.5" />
                    </span>
                    <div>
                      <div>Journal / Note</div>
                      <div className="text-[10px] text-ink-faint">VJOURNAL · Markdown</div>
                    </div>
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <div className="flex-1 space-y-7 overflow-y-auto pr-0.5">
        {/* 1. VEVENT Schedule Section */}
        <section>
          <div className="mb-2.5 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="h-2 w-2 rounded-full bg-event" />
              <h2 className="text-xs font-semibold tracking-wider text-ink-muted uppercase">
                Schedule ({eventOccurrences.length})
              </h2>
            </div>
            <button
              type="button"
              onClick={() => onCreateItem("VEVENT", dateKey)}
              className="text-xs font-medium text-ink-faint hover:text-event"
            >
              + Event
            </button>
          </div>

          {eventOccurrences.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border bg-surface/50 px-4 py-5 text-center text-xs text-ink-faint">
              No events scheduled for {formatDayHeader(dateKey).toLowerCase()}.
            </div>
          ) : (
            <div className="space-y-2">
              {eventOccurrences.map((occ) => {
                const cal = enabledCalendarMap.get(occ.item.calendar_id);
                const color = cal?.color || "var(--event)";
                // Agenda view automatically checks past VEVENTs unless overridden!
                const { checked, isAuto } = resolveEventChecked(
                  occ,
                  eventChecks,
                  now,
                  true
                );

                return (
                  <div
                    key={`${occ.item.uid}-${occ.occurrenceKey}`}
                    className={`group flex items-start gap-3 rounded-xl border border-border bg-surface px-3.5 py-3 transition hover:border-border-strong ${
                      checked ? "opacity-65" : ""
                    }`}
                  >
                    {/* Checkable VEVENT checkbox */}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleEventCheck(occ, true);
                      }}
                      title={
                        isAuto
                          ? "Automatically checked because event time passed — click to uncheck"
                          : checked
                            ? "Uncheck event"
                            : "Mark event done"
                      }
                      className={`mt-0.5 hit flex h-6 w-6 shrink-0 items-center justify-center rounded-md border transition ${
                        checked
                          ? "border-event bg-event text-white"
                          : "border-border-strong bg-bg hover:border-event"
                      }`}
                    >
                      {checked && <Check className="h-3.5 w-3.5 stroke-[2.5]" />}
                    </button>

                    {/* Color bar */}
                    <span
                      className="mt-1 h-8 w-1 shrink-0 rounded-full"
                      style={{ backgroundColor: color }}
                    />

                    {/* Event details */}
                    <button
                      type="button"
                      onClick={() => onEditItem(occ.item)}
                      className="min-w-0 flex-1 text-left"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`text-sm font-medium ${
                            checked ? "text-ink-muted line-through" : "text-ink"
                          }`}
                        >
                          {occ.item.summary}
                        </span>
                        {isAuto && (
                          <span className="rounded-full bg-surface-2 px-1.5 py-0.5 text-[10px] font-medium text-ink-faint">
                            passed
                          </span>
                        )}
                        {cal && cal.source_type !== "local" && (
                          <span
                            className="rounded-full px-1.5 py-0.5 text-[10px] font-medium text-white/95"
                            style={{ backgroundColor: color }}
                          >
                            {cal.name}
                          </span>
                        )}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-ink-muted">
                        <span className="inline-flex items-center gap-1">
                          <Clock className="h-3 w-3 text-ink-faint" />
                          {occ.allDay
                            ? "All day"
                            : `${formatTime(occ.startDate)} – ${formatTime(occ.endDate)}`}
                        </span>
                        {occ.item.location && (
                          <span className="inline-flex items-center gap-1 truncate">
                            <MapPin className="h-3 w-3 text-ink-faint" />
                            <span className="truncate">{occ.item.location}</span>
                          </span>
                        )}
                      </div>
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* 2. VTODO Tasks Section */}
        <section>
          <div className="mb-2.5 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="h-2 w-2 rounded-full bg-todo" />
              <h2 className="text-xs font-semibold tracking-wider text-ink-muted uppercase">
                Tasks ({dueTodos.length + overdueTodos.length})
              </h2>
            </div>
            <button
              type="button"
              onClick={() => onCreateItem("VTODO", dateKey)}
              className="text-xs font-medium text-ink-faint hover:text-todo"
            >
              + Task
            </button>
          </div>

          {dueTodos.length === 0 && overdueTodos.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border bg-surface/50 px-4 py-5 text-center text-xs text-ink-faint">
              No tasks due {formatDayHeader(dateKey).toLowerCase()}.
            </div>
          ) : (
            <div className="space-y-2">
              {overdueTodos.map((todo) => (
                <AgendaTodoRow
                  key={todo.uid}
                  todo={todo}
                  overdue
                  onToggle={() => toggleTodo(todo)}
                  onEdit={() => onEditItem(todo)}
                />
              ))}
              {dueTodos.map((todo) => (
                <AgendaTodoRow
                  key={todo.uid}
                  todo={todo}
                  overdue={false}
                  onToggle={() => toggleTodo(todo)}
                  onEdit={() => onEditItem(todo)}
                />
              ))}
            </div>
          )}
        </section>

        {/* 3. VJOURNAL Section (Default Daily Journal + Extra Journals) */}
        <section>
          <div className="mb-2.5 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="h-2 w-2 rounded-full bg-journal" />
              <h2 className="text-xs font-semibold tracking-wider text-ink-muted uppercase">
                Journal
              </h2>
            </div>
            <button
              type="button"
              onClick={() => onCreateItem("VJOURNAL", dateKey)}
              className="text-xs font-medium text-ink-faint hover:text-journal"
            >
              + Extra Note
            </button>
          </div>

          {/* Default daily VJOURNAL card */}
          <button
            type="button"
            onClick={() => onOpenJournal(defaultJournal)}
            className="w-full rounded-2xl border border-border bg-surface p-4 text-left transition hover:border-journal/50 hover:shadow-sm"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <BookOpen className="h-4 w-4 text-journal" />
                <span className="text-sm font-semibold text-ink">
                  {defaultJournal.summary}
                </span>
                <span className="rounded-full bg-journal-soft px-2 py-0.5 text-[10px] font-semibold text-journal">
                  Daily Journal
                </span>
              </div>
              <span className="text-xs font-medium text-journal">
                {defaultJournal.description.trim() ? "Continue →" : "Write →"}
              </span>
            </div>

            {defaultJournal.description.trim() ? (
              <div className="mt-3 border-t border-border/70 pt-3">
                <MarkdownPreview markdown={defaultJournal.description} compact />
              </div>
            ) : (
              <p className="mt-2 text-xs italic text-ink-faint">
                Every day has a default VJOURNAL entry ready. Click to open distraction-free notes.
              </p>
            )}
          </button>

          {/* Additional VJOURNALs for this day */}
          {extraJournals.length > 0 && (
            <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
              {extraJournals.map((j) => (
                <button
                  key={j.uid}
                  type="button"
                  onClick={() => onOpenJournal(j)}
                  className="flex items-center justify-between rounded-xl border border-border bg-surface px-3.5 py-2.5 text-left transition hover:border-journal/40"
                >
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium text-ink">
                      {j.summary}
                    </div>
                    <div className="truncate text-xs text-ink-faint">
                      {j.description.trim().split("\n")[0] || "Empty note"}
                    </div>
                  </div>
                  <BookOpen className="ml-2 h-3.5 w-3.5 shrink-0 text-journal/70" />
                </button>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

function AgendaTodoRow({
  todo,
  overdue,
  onToggle,
  onEdit,
}: {
  todo: CalItem;
  overdue: boolean;
  onToggle: () => void;
  onEdit: () => void;
}) {
  const completed = todo.status === "COMPLETED";
  return (
    <div
      className={`flex items-center gap-3 rounded-xl border bg-surface px-3.5 py-3 transition hover:border-border-strong ${
        overdue ? "border-danger/40" : "border-border"
      } ${completed ? "opacity-60" : ""}`}
    >
      <button
        type="button"
        onClick={onToggle}
        className={`hit flex h-6 w-6 shrink-0 items-center justify-center rounded-md border transition ${
          completed
            ? "border-todo bg-todo text-white"
            : "border-border-strong bg-bg hover:border-todo"
        }`}
        aria-label={completed ? "Mark task incomplete" : "Complete task"}
      >
        {completed && <Check className="h-3.5 w-3.5 stroke-[2.5]" />}
      </button>

      <button type="button" onClick={onEdit} className="min-w-0 flex-1 text-left">
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`text-sm font-medium ${
              completed ? "text-ink-muted line-through" : "text-ink"
            }`}
          >
            {todo.summary}
          </span>
          {overdue && (
            <span className="rounded-full bg-danger-soft px-1.5 py-0.5 text-[10px] font-semibold text-danger">
              Overdue · {todo.due?.slice(0, 10)}
            </span>
          )}
          {todo.priority >= 1 && todo.priority <= 4 && (
            <span className="rounded-full bg-danger-soft px-1.5 py-0.5 text-[10px] font-semibold text-danger">
              High
            </span>
          )}
          {todo.priority === 5 && (
            <span className="rounded-full bg-journal-soft px-1.5 py-0.5 text-[10px] font-semibold text-journal">
              Med
            </span>
          )}
        </div>
        {todo.categories.length > 0 && (
          <div className="mt-0.5 flex flex-wrap gap-1">
            {todo.categories.map((c) => (
              <span key={c} className="text-[11px] text-ink-faint">
                #{c}
              </span>
            ))}
          </div>
        )}
      </button>
    </div>
  );
}
