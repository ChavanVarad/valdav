import { useMemo, useState } from "react";
import { BookOpen, ChevronLeft, ChevronRight } from "lucide-react";
import type { CalItem, ComponentKind, EventOccurrence } from "../types";
import {
  addMonths,
  expandAllEvents,
  extractDateKey,
  formatDayHeader,
  formatHumanDate,
  formatTime,
  getMonthGrid,
  parseDateKey,
  resolveEventChecked,
  todayKey,
} from "../lib/dates";
import { useValdav } from "../store/useValdavStore";
import {
  AddItemSheet,
  Empty,
  Fab,
  Group,
  IconBtn,
  Row,
  RowCheck,
  SectionLabel,
  TopBar,
} from "./ui";

interface Props {
  onCreateItem: (kind: ComponentKind, dateKey: string) => void;
  onEditItem: (item: CalItem) => void;
  onOpenJournal: (item: CalItem) => void;
}

const WEEKDAYS = ["M", "T", "W", "T", "F", "S", "S"];

export function MobileCalendar({ onCreateItem, onEditItem, onOpenJournal }: Props) {
  const { calendars, items, eventChecks, now, toggleTodo, toggleEventCheck, getJournalsForDate } =
    useValdav();
  const today = todayKey(now);
  const [selected, setSelected] = useState(today);
  const [year, setYear] = useState(() => new Date().getFullYear());
  const [month, setMonth] = useState(() => new Date().getMonth());
  const [addOpen, setAddOpen] = useState(false);

  const calMap = useMemo(() => new Map(calendars.map((c) => [c.id, c])), [calendars]);
  const cells = useMemo(() => getMonthGrid(year, month), [year, month]);
  const rangeStart = cells[0];
  const rangeEnd = cells[cells.length - 1];

  const { events, todos, notes } = useMemo(() => {
    const events = new Map<string, EventOccurrence[]>();
    const todos = new Map<string, CalItem[]>();
    const notes = new Set<string>();
    const vevents: CalItem[] = [];
    for (const item of items) {
      if (calMap.get(item.calendar_id)?.enabled === false) continue;
      if (item.kind === "VEVENT") {
        vevents.push(item);
      } else if (item.kind === "VTODO") {
        const k = extractDateKey(item.due) ?? extractDateKey(item.dtstart);
        if (k && k >= rangeStart && k <= rangeEnd) todos.set(k, [...(todos.get(k) ?? []), item]);
      } else if (item.kind === "VJOURNAL") {
        const k = item.journal_date ?? extractDateKey(item.dtstart);
        if (k && (item.description.trim() || !item.is_daily_default)) notes.add(k);
      }
    }
    for (const o of expandAllEvents(vevents, rangeStart, rangeEnd)) {
      events.set(o.dateKey, [...(events.get(o.dateKey) ?? []), o]);
    }
    for (const list of events.values())
      list.sort((a, b) =>
        a.allDay !== b.allDay ? (a.allDay ? -1 : 1) : a.startDate.getTime() - b.startDate.getTime()
      );
    return { events, todos, notes };
  }, [items, calMap, rangeStart, rangeEnd]);

  const step = (delta: number) => {
    const n = addMonths(year, month, delta);
    setYear(n.year);
    setMonth(n.month);
  };
  const jumpToday = () => {
    const d = parseDateKey(today);
    setYear(d.getFullYear());
    setMonth(d.getMonth());
    setSelected(today);
  };

  const dayEvents = events.get(selected) ?? [];
  const dayTodos = todos.get(selected) ?? [];
  const dayJournals = getJournalsForDate(selected);

  return (
    <div className="relative h-full">
      <div className="h-full overflow-y-auto pb-28">
        <TopBar
          title={new Date(year, month, 1).toLocaleDateString(undefined, {
            month: "long",
            year: "numeric",
          })}
          right={
            <>
              <IconBtn label="Previous month" onClick={() => step(-1)}>
                <ChevronLeft className="h-6 w-6" />
              </IconBtn>
              <IconBtn label="Next month" onClick={() => step(1)}>
                <ChevronRight className="h-6 w-6" />
              </IconBtn>
            </>
          }
        />

        <div className="px-2">
          <div className="grid grid-cols-7 pb-1">
            {WEEKDAYS.map((w, i) => (
              <div key={i} className="py-2 text-center text-xs font-semibold text-ink-faint">
                {w}
              </div>
            ))}
          </div>
          <div className="grid grid-cols-7">
            {cells.map((dk) => {
              const d = parseDateKey(dk);
              const inMonth = d.getMonth() === month;
              const isSel = dk === selected;
              const isToday = dk === today;
              const hasE = (events.get(dk)?.length ?? 0) > 0;
              const hasT = (todos.get(dk)?.length ?? 0) > 0;
              const hasN = notes.has(dk);
              return (
                <button
                  key={dk}
                  type="button"
                  onClick={() => setSelected(dk)}
                  aria-label={formatHumanDate(dk)}
                  aria-pressed={isSel}
                  className="flex h-14 flex-col items-center justify-center gap-1"
                >
                  <span
                    className={`flex h-9 w-9 items-center justify-center rounded-full text-[16px] ${
                      isSel
                        ? "bg-accent font-semibold text-white"
                        : isToday
                          ? "font-bold text-accent ring-1 ring-accent"
                          : inMonth
                            ? "text-ink"
                            : "text-ink-faint/60"
                    }`}
                  >
                    {d.getDate()}
                  </span>
                  <span className="flex h-1.5 items-center gap-1">
                    {hasE && <span className="h-1.5 w-1.5 rounded-full bg-event" />}
                    {hasT && <span className="h-1.5 w-1.5 rounded-full bg-todo" />}
                    {hasN && <span className="h-1.5 w-1.5 rounded-full bg-journal" />}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="mt-2 flex items-center justify-between px-5 pt-5">
          <div>
            <h2 className="text-xl font-semibold text-ink">{formatDayHeader(selected)}</h2>
            <p className="text-sm text-ink-muted">{formatHumanDate(selected)}</p>
          </div>
          {selected !== today && (
            <button
              type="button"
              onClick={jumpToday}
              className="h-11 rounded-full px-4 text-[15px] font-medium text-accent active:bg-accent-soft"
            >
              Today
            </button>
          )}
        </div>

        <SectionLabel>Events</SectionLabel>
        {dayEvents.length === 0 ? (
          <Empty>No events</Empty>
        ) : (
          <Group>
            {dayEvents.map((occ) => {
              const color = calMap.get(occ.item.calendar_id)?.color || "var(--event)";
              const { checked } = resolveEventChecked(occ, eventChecks, now, false);
              return (
                <Row
                  key={`${occ.item.uid}-${occ.occurrenceKey}`}
                  check={
                    <RowCheck
                      checked={checked}
                      color={color}
                      label={checked ? "Uncheck event" : "Check off event"}
                      onToggle={() => toggleEventCheck(occ, false)}
                    />
                  }
                  title={occ.item.summary}
                  meta={
                    occ.allDay
                      ? "All day"
                      : `${formatTime(occ.startDate)} – ${formatTime(occ.endDate)}`
                  }
                  done={checked}
                  onClick={() => onEditItem(occ.item)}
                />
              );
            })}
          </Group>
        )}

        <SectionLabel>Tasks</SectionLabel>
        {dayTodos.length === 0 ? (
          <Empty>No tasks due</Empty>
        ) : (
          <Group>
            {dayTodos.map((t) => (
              <Row
                key={t.uid}
                check={
                  <RowCheck
                    checked={t.status === "COMPLETED"}
                    label="Toggle task"
                    onToggle={() => toggleTodo(t)}
                  />
                }
                title={t.summary}
                done={t.status === "COMPLETED"}
                onClick={() => onEditItem(t)}
              />
            ))}
          </Group>
        )}

        <SectionLabel>Journal</SectionLabel>
        <Group>
          {dayJournals.map((j) => (
            <Row
              key={j.uid}
              title={
                <span className="flex items-center gap-2">
                  <BookOpen className="h-4 w-4 shrink-0 text-journal" />
                  <span className="truncate">{j.is_daily_default ? "Daily journal" : j.summary}</span>
                </span>
              }
              meta={j.description.trim().split("\n")[0] || "Tap to write"}
              onClick={() => onOpenJournal(j)}
            />
          ))}
        </Group>
      </div>

      <Fab label="Add" onClick={() => setAddOpen(true)} />
      <AddItemSheet
        open={addOpen}
        onClose={() => setAddOpen(false)}
        onPick={(k) => onCreateItem(k, selected)}
      />
    </div>
  );
}
