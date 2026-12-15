import { useMemo, useState } from "react";
import {
  BookOpen,
  Calendar as CalendarIcon,
  Check,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Plus,
} from "lucide-react";
import type { CalItem, ComponentKind, EventOccurrence } from "../types";
import {
  addDays,
  addMonths,
  expandEventOccurrences,
  extractDateKey,
  formatHumanDate,
  formatTime,
  getMonthGrid,
  getWeekGrid,
  parseDateKey,
  resolveEventChecked,
  todayKey,
} from "../lib/dates";
import { useValdav } from "../store/useValdavStore";

interface CalendarViewProps {
  onCreateItem: (kind: ComponentKind, dateKey: string) => void;
  onEditItem: (item: CalItem) => void;
  onOpenJournal: (item: CalItem) => void;
}

type CalMode = "month" | "week";
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export function CalendarView({
  onCreateItem,
  onEditItem,
  onOpenJournal,
}: CalendarViewProps) {
  const {
    calendars,
    items,
    eventChecks,
    now,
    toggleTodo,
    toggleEventCheck,
    getJournalsForDate,
  } = useValdav();

  const today = todayKey(now);
  const [selectedDate, setSelectedDate] = useState(today);
  const [mode, setMode] = useState<CalMode>("month");
  const [viewYear, setViewYear] = useState(() => new Date().getFullYear());
  const [viewMonth, setViewMonth] = useState(() => new Date().getMonth());

  const calMap = useMemo(
    () => new Map(calendars.map((c) => [c.id, c])),
    [calendars]
  );

  const visibleCells = useMemo(() => {
    if (mode === "month") return getMonthGrid(viewYear, viewMonth);
    return getWeekGrid(selectedDate);
  }, [mode, viewYear, viewMonth, selectedDate]);

  const rangeStart = visibleCells[0];
  const rangeEnd = visibleCells[visibleCells.length - 1];

  // Index VEVENT, VTODO, VJOURNAL by dateKey across visible range
  const { eventsByDate, todosByDate, writtenJournalsByDate } = useMemo(() => {
    const evMap = new Map<string, EventOccurrence[]>();
    const tdMap = new Map<string, CalItem[]>();
    const jrMap = new Map<string, CalItem[]>();

    for (const item of items) {
      const cal = calMap.get(item.calendar_id);
      if (cal && !cal.enabled) continue;

      if (item.kind === "VEVENT") {
        const occs = expandEventOccurrences(item, rangeStart, rangeEnd);
        for (const occ of occs) {
          const list = evMap.get(occ.dateKey) || [];
          list.push(occ);
          evMap.set(occ.dateKey, list);
        }
      } else if (item.kind === "VTODO") {
        const dk = extractDateKey(item.due) ?? extractDateKey(item.dtstart);
        if (dk && dk >= rangeStart && dk <= rangeEnd) {
          const list = tdMap.get(dk) || [];
          list.push(item);
          tdMap.set(dk, list);
        }
      } else if (item.kind === "VJOURNAL") {
        const dk = item.journal_date ?? extractDateKey(item.dtstart);
        if (dk && dk >= rangeStart && dk <= rangeEnd) {
          const hasContent =
            item.description.trim().length > 0 || !item.is_daily_default;
          if (hasContent) {
            const list = jrMap.get(dk) || [];
            list.push(item);
            jrMap.set(dk, list);
          }
        }
      }
    }

    for (const [, list] of evMap) {
      list.sort((a, b) => {
        if (a.allDay !== b.allDay) return a.allDay ? -1 : 1;
        return a.startDate.getTime() - b.startDate.getTime();
      });
    }

    return {
      eventsByDate: evMap,
      todosByDate: tdMap,
      writtenJournalsByDate: jrMap,
    };
  }, [items, calMap, rangeStart, rangeEnd]);

  const monthTitle = useMemo(() => {
    const d =
      mode === "month"
        ? new Date(viewYear, viewMonth, 1)
        : parseDateKey(selectedDate);
    return d.toLocaleDateString(undefined, { month: "long", year: "numeric" });
  }, [mode, viewYear, viewMonth, selectedDate]);

  const handleStep = (delta: number) => {
    if (mode === "month") {
      const next = addMonths(viewYear, viewMonth, delta);
      setViewYear(next.year);
      setViewMonth(next.month);
    } else {
      const next = addDays(selectedDate, delta * 7);
      setSelectedDate(next);
      const d = parseDateKey(next);
      setViewYear(d.getFullYear());
      setViewMonth(d.getMonth());
    }
  };

  const handleJumpToday = () => {
    const t = todayKey();
    setSelectedDate(t);
    const d = parseDateKey(t);
    setViewYear(d.getFullYear());
    setViewMonth(d.getMonth());
  };

  // Selected day details
  const selectedEvents = eventsByDate.get(selectedDate) ?? [];
  const selectedTodos = todosByDate.get(selectedDate) ?? [];
  const selectedJournals = getJournalsForDate(selectedDate);

  return (
    <div className="flex h-full flex-col lg:flex-row">
      {/* Calendar Grid Pane */}
      <div className="flex min-h-0 flex-1 flex-col px-4 pt-5 pb-4 sm:px-6 sm:pt-6">
        {/* Controls */}
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-bold tracking-tight text-ink sm:text-2xl">
              {monthTitle}
            </h1>
            <div className="flex items-center rounded-lg border border-border bg-surface p-0.5">
              <button
                type="button"
                onClick={() => handleStep(-1)}
                className="rounded-md p-1 text-ink-muted hover:bg-surface-hover hover:text-ink"
                aria-label="Previous"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={handleJumpToday}
                className="px-2 text-xs font-medium text-accent hover:underline"
              >
                Today
              </button>
              <button
                type="button"
                onClick={() => handleStep(1)}
                className="rounded-md p-1 text-ink-muted hover:bg-surface-hover hover:text-ink"
                aria-label="Next"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="flex rounded-lg border border-border bg-surface p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setMode("month")}
                className={`rounded-md px-2.5 py-1 font-medium transition ${
                  mode === "month"
                    ? "bg-accent text-white"
                    : "text-ink-muted hover:text-ink"
                }`}
              >
                Month
              </button>
              <button
                type="button"
                onClick={() => setMode("week")}
                className={`rounded-md px-2.5 py-1 font-medium transition ${
                  mode === "week"
                    ? "bg-accent text-white"
                    : "text-ink-muted hover:text-ink"
                }`}
              >
                Week
              </button>
            </div>
          </div>
        </div>

        {/* Weekday header */}
        <div className="mb-1 grid grid-cols-7 text-center text-[11px] font-semibold tracking-wider text-ink-faint uppercase">
          {WEEKDAYS.map((w) => (
            <div key={w} className="py-1">
              {w}
            </div>
          ))}
        </div>

        {/* Grid */}
        <div
          className={`grid min-h-0 flex-1 grid-cols-7 gap-1 ${
            mode === "month" ? "grid-rows-6" : "grid-rows-1"
          }`}
        >
          {visibleCells.map((dk) => {
            const d = parseDateKey(dk);
            const inCurrentMonth = d.getMonth() === viewMonth;
            const isSelected = dk === selectedDate;
            const isTodayCell = dk === today;
            const dayEvents = eventsByDate.get(dk) ?? [];
            const dayTodos = todosByDate.get(dk) ?? [];
            const dayJournals = writtenJournalsByDate.get(dk) ?? [];

            const maxPills = mode === "week" ? 12 : 3;
            const pills: Array<{
              key: string;
              label: string;
              kind: ComponentKind;
              color?: string;
              done?: boolean;
            }> = [
              ...dayEvents.map((occ) => ({
                key: `e-${occ.item.uid}-${occ.occurrenceKey}`,
                label: occ.allDay
                  ? occ.item.summary
                  : `${formatTime(occ.startDate)} ${occ.item.summary}`,
                kind: "VEVENT" as const,
                color: calMap.get(occ.item.calendar_id)?.color,
                done: resolveEventChecked(occ, eventChecks, now, false).checked,
              })),
              ...dayTodos.map((t) => ({
                key: `t-${t.uid}`,
                label: t.summary,
                kind: "VTODO" as const,
                done: t.status === "COMPLETED",
              })),
              ...dayJournals.map((j) => ({
                key: `j-${j.uid}`,
                label: j.is_daily_default ? "Journal" : j.summary,
                kind: "VJOURNAL" as const,
              })),
            ];

            return (
              <button
                key={dk}
                type="button"
                onClick={() => setSelectedDate(dk)}
                className={`flex min-h-[64px] flex-col overflow-hidden rounded-xl border p-1.5 text-left transition sm:p-2 ${
                  isSelected
                    ? "border-accent bg-accent-soft/40 ring-1 ring-accent/40"
                    : "border-border bg-surface hover:border-border-strong"
                } ${!inCurrentMonth && mode === "month" ? "opacity-45" : ""}`}
              >
                <div className="mb-1 flex items-center justify-between">
                  <span
                    className={`inline-flex h-6 w-6 items-center justify-center rounded-full text-xs font-semibold ${
                      isTodayCell
                        ? "bg-accent text-white"
                        : isSelected
                          ? "text-accent"
                          : "text-ink"
                    }`}
                  >
                    {d.getDate()}
                  </span>

                  {/* Compact mobile dots */}
                  <div className="flex items-center gap-0.5 sm:hidden">
                    {dayEvents.length > 0 && (
                      <span className="h-1.5 w-1.5 rounded-full bg-event" />
                    )}
                    {dayTodos.length > 0 && (
                      <span className="h-1.5 w-1.5 rounded-full bg-todo" />
                    )}
                    {dayJournals.length > 0 && (
                      <span className="h-1.5 w-1.5 rounded-full bg-journal" />
                    )}
                  </div>
                </div>

                {/* Desktop / tablet pills */}
                <div className="hidden w-full flex-1 space-y-0.5 overflow-hidden sm:block">
                  {pills.slice(0, maxPills).map((p) => (
                    <div
                      key={p.key}
                      className={`truncate rounded px-1.5 py-0.5 text-[10px] font-medium leading-tight ${
                        p.kind === "VEVENT"
                          ? "bg-event-soft text-event"
                          : p.kind === "VTODO"
                            ? "bg-todo-soft text-todo"
                            : "bg-journal-soft text-journal"
                      } ${p.done ? "line-through opacity-60" : ""}`}
                      style={
                        p.kind === "VEVENT" && p.color
                          ? {
                              borderLeft: `2px solid ${p.color}`,
                            }
                          : undefined
                      }
                    >
                      {p.label}
                    </div>
                  ))}
                  {pills.length > maxPills && (
                    <div className="px-1 text-[10px] font-medium text-ink-faint">
                      +{pills.length - maxPills} more
                    </div>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Selected Day Inspector Drawer */}
      <aside className="flex max-h-[42vh] flex-col border-t border-border bg-surface/70 px-4 py-4 pb-24 sm:px-5 lg:max-h-none lg:w-88 lg:border-t-0 lg:border-l lg:pb-6">
        <div className="mb-3 flex items-start justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-ink">
              {formatHumanDate(selectedDate)}
            </h2>
            <p className="text-[11px] text-ink-faint">
              {selectedEvents.length} events · {selectedTodos.length} tasks ·{" "}
              {selectedJournals.length} journal{selectedJournals.length === 1 ? "" : "s"}
            </p>
          </div>
        </div>

        {/* Quick add buttons for selected day */}
        <div className="mb-4 grid grid-cols-3 gap-1.5">
          <button
            type="button"
            onClick={() => onCreateItem("VEVENT", selectedDate)}
            className="flex items-center justify-center gap-1 rounded-lg border border-border bg-surface py-1.5 text-[11px] font-medium text-event hover:bg-event-soft"
          >
            <Plus className="h-3 w-3" /> Event
          </button>
          <button
            type="button"
            onClick={() => onCreateItem("VTODO", selectedDate)}
            className="flex items-center justify-center gap-1 rounded-lg border border-border bg-surface py-1.5 text-[11px] font-medium text-todo hover:bg-todo-soft"
          >
            <Plus className="h-3 w-3" /> Task
          </button>
          <button
            type="button"
            onClick={() => onCreateItem("VJOURNAL", selectedDate)}
            className="flex items-center justify-center gap-1 rounded-lg border border-border bg-surface py-1.5 text-[11px] font-medium text-journal hover:bg-journal-soft"
          >
            <Plus className="h-3 w-3" /> Note
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto pr-0.5">
          {/* Day's Journals (default daily VJOURNAL always shown!) */}
          <div>
            <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold text-ink-faint uppercase">
              <BookOpen className="h-3 w-3 text-journal" /> Journals
            </div>
            <div className="space-y-1.5">
              {selectedJournals.map((j) => (
                <button
                  key={j.uid}
                  type="button"
                  onClick={() => onOpenJournal(j)}
                  className="flex w-full items-center justify-between rounded-xl border border-border bg-surface px-3 py-2 text-left transition hover:border-journal/50"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-xs font-semibold text-ink">
                        {j.is_daily_default ? "Daily Journal" : j.summary}
                      </span>
                      {j.is_daily_default && (
                        <span className="rounded bg-journal-soft px-1.5 py-0.5 text-[9px] font-semibold text-journal">
                          Default
                        </span>
                      )}
                    </div>
                    <p className="truncate text-[11px] text-ink-faint">
                      {j.description.trim()
                        ? j.description.trim().split("\n")[0]
                        : "Click to write..."}
                    </p>
                  </div>
                </button>
              ))}
            </div>
          </div>

          {/* Day's Events */}
          <div>
            <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold text-ink-faint uppercase">
              <CalendarIcon className="h-3 w-3 text-event" /> Events
            </div>
            {selectedEvents.length === 0 ? (
              <p className="text-xs text-ink-faint">No events</p>
            ) : (
              <div className="space-y-1.5">
                {selectedEvents.map((occ) => {
                  const cal = calMap.get(occ.item.calendar_id);
                  const { checked } = resolveEventChecked(
                    occ,
                    eventChecks,
                    now,
                    false
                  );
                  return (
                    <div
                      key={`${occ.item.uid}-${occ.occurrenceKey}`}
                      className="flex items-center gap-2 rounded-xl border border-border bg-surface px-2.5 py-2"
                    >
                      <button
                        type="button"
                        onClick={() => toggleEventCheck(occ, false)}
                        className={`hit flex h-6 w-6 shrink-0 items-center justify-center rounded-md border ${
                          checked
                            ? "border-event bg-event text-white"
                            : "border-border-strong bg-bg"
                        }`}
                      >
                        {checked && <Check className="h-4 w-4 stroke-[2.5]" />}
                      </button>
                      <button
                        type="button"
                        onClick={() => onEditItem(occ.item)}
                        className="min-w-0 flex-1 text-left"
                      >
                        <div
                          className={`truncate text-xs font-medium ${
                            checked ? "text-ink-muted line-through" : "text-ink"
                          }`}
                        >
                          {occ.item.summary}
                        </div>
                        <div className="flex items-center gap-1.5 text-[10px] text-ink-faint">
                          <span>
                            {occ.allDay
                              ? "All day"
                              : `${formatTime(occ.startDate)}–${formatTime(occ.endDate)}`}
                          </span>
                          {cal && cal.source_type !== "local" && (
                            <span>· {cal.name}</span>
                          )}
                        </div>
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Day's Tasks */}
          <div>
            <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold text-ink-faint uppercase">
              <CheckSquare className="h-3 w-3 text-todo" /> Tasks
            </div>
            {selectedTodos.length === 0 ? (
              <p className="text-xs text-ink-faint">No tasks due</p>
            ) : (
              <div className="space-y-1.5">
                {selectedTodos.map((t) => {
                  const done = t.status === "COMPLETED";
                  return (
                    <div
                      key={t.uid}
                      className="flex items-center gap-2 rounded-xl border border-border bg-surface px-2.5 py-2"
                    >
                      <button
                        type="button"
                        onClick={() => toggleTodo(t)}
                        className={`hit flex h-6 w-6 shrink-0 items-center justify-center rounded-md border ${
                          done
                            ? "border-todo bg-todo text-white"
                            : "border-border-strong bg-bg"
                        }`}
                      >
                        {done && <Check className="h-4 w-4 stroke-[2.5]" />}
                      </button>
                      <button
                        type="button"
                        onClick={() => onEditItem(t)}
                        className={`min-w-0 flex-1 truncate text-left text-xs font-medium ${
                          done ? "text-ink-muted line-through" : "text-ink"
                        }`}
                      >
                        {t.summary}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </aside>
    </div>
  );
}
