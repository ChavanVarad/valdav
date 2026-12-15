import { useMemo, useState } from "react";
import { BookOpen, ChevronLeft, ChevronRight, RefreshCw, Settings, Trash2 } from "lucide-react";
import type { CalItem, ComponentKind } from "../types";
import {
  addDays,
  expandAllEvents,
  extractDateKey,
  formatDayHeader,
  formatHumanDate,
  formatShortDate,
  formatTime,
  resolveEventChecked,
  todayKey,
} from "../lib/dates";
import { useValdav } from "../store/useValdavStore";
import { ConfirmDialog } from "../components/ConfirmDialog";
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
  onOpenSettings: () => void;
}

export function MobileAgenda({
  onCreateItem,
  onEditItem,
  onOpenJournal,
  onOpenSettings,
}: Props) {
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
    deleteItem,
  } = useValdav();

  const [dateKey, setDateKey] = useState(() => todayKey());
  const [addOpen, setAddOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<CalItem | null>(null);
  const today = todayKey(now);
  const isToday = dateKey === today;

  const calMap = useMemo(() => new Map(calendars.map((c) => [c.id, c])), [calendars]);
  const hasRemote = calendars.some(
    (c) => (c.source_type === "ics_feed" || c.source_type === "caldav") && c.enabled
  );
  const syncing = Object.values(syncingIds).some(Boolean);

  const events = useMemo(
    () =>
      expandAllEvents(
        items.filter((i) => i.kind === "VEVENT" && (calMap.get(i.calendar_id)?.enabled ?? true)),
        dateKey,
        dateKey
      ).sort((a, b) =>
          a.allDay !== b.allDay
            ? a.allDay
              ? -1
              : 1
            : a.startDate.getTime() - b.startDate.getTime()
        ),
    [items, calMap, dateKey]
  );

  const { due, overdue } = useMemo(() => {
    const due: CalItem[] = [];
    const overdue: CalItem[] = [];
    for (const t of items) {
      if (t.kind !== "VTODO" || !(calMap.get(t.calendar_id)?.enabled ?? true)) continue;
      const k = extractDateKey(t.due) ?? extractDateKey(t.dtstart);
      const open = t.status !== "COMPLETED" && t.status !== "CANCELLED";
      if (k === dateKey) due.push(t);
      else if (isToday && k && k < today && open) overdue.push(t);
    }
    const byDone = (a: CalItem, b: CalItem) =>
      Number(a.status === "COMPLETED") - Number(b.status === "COMPLETED");
    return { due: due.sort(byDone), overdue };
  }, [items, calMap, dateKey, isToday, today]);

  const journals = useMemo(() => getJournalsForDate(dateKey), [getJournalsForDate, dateKey]);
  const daily = journals[0];
  const extras = journals.slice(1);
  const preview = daily.description.trim();
  const taskCount = due.length + overdue.length;

  const todoMeta = (t: CalItem, isOverdue: boolean) => {
    const bits: React.ReactNode[] = [];
    if (isOverdue && t.due)
      bits.push(
        <span key="o" className="font-medium text-danger">
          Overdue · {formatShortDate(t.due.slice(0, 10))}
        </span>
      );
    if (t.priority >= 1 && t.priority <= 4) bits.push("High priority");
    if (t.priority === 5) bits.push("Medium priority");
    if (t.categories.length) bits.push(t.categories.map((c) => `#${c}`).join(" "));
    if (!bits.length) return undefined;
    return bits.flatMap((b, i) => (i ? [" · ", b] : [b]));
  };

  return (
    <div className="relative h-full">
      <div className="h-full overflow-y-auto pb-28">
        <TopBar
          title={formatDayHeader(dateKey)}
          subtitle={formatHumanDate(dateKey)}
          right={
            <>
              {hasRemote && (
                <IconBtn label="Sync calendars" onClick={() => syncAllFeeds()} disabled={syncing}>
                  <RefreshCw className={`h-5 w-5 ${syncing ? "animate-spin" : ""}`} />
                </IconBtn>
              )}
              <IconBtn label="Settings" onClick={onOpenSettings}>
                <Settings className="h-5 w-5" />
              </IconBtn>
            </>
          }
        />

        {/* Day switcher */}
        <div className="flex items-center gap-2 px-4 pt-1">
          <IconBtn label="Previous day" onClick={() => setDateKey((d) => addDays(d, -1))}>
            <ChevronLeft className="h-6 w-6" />
          </IconBtn>
          <button
            type="button"
            onClick={() => setDateKey(todayKey())}
            disabled={isToday}
            className="h-11 flex-1 rounded-full bg-surface-2 text-[15px] font-medium text-ink disabled:text-ink-faint"
          >
            {isToday ? "Today" : "Back to today"}
          </button>
          <IconBtn label="Next day" onClick={() => setDateKey((d) => addDays(d, 1))}>
            <ChevronRight className="h-6 w-6" />
          </IconBtn>
        </div>

        <SectionLabel>Schedule</SectionLabel>
        {events.length === 0 ? (
          <Empty>Nothing scheduled</Empty>
        ) : (
          <Group>
            {events.map((occ) => {
              const cal = calMap.get(occ.item.calendar_id);
              const color = cal?.color || "var(--event)";
              const { checked } = resolveEventChecked(occ, eventChecks, now, true);
              const when = occ.allDay
                ? "All day"
                : `${formatTime(occ.startDate)} – ${formatTime(occ.endDate)}`;
              return (
                <Row
                  key={`${occ.item.uid}-${occ.occurrenceKey}`}
                  check={
                    <RowCheck
                      checked={checked}
                      color={color}
                      label={checked ? "Uncheck event" : "Check off event"}
                      onToggle={() => toggleEventCheck(occ, true)}
                    />
                  }
                  title={occ.item.summary}
                  meta={[when, occ.item.location].filter(Boolean).join(" · ")}
                  done={checked}
                  onClick={() => onEditItem(occ.item)}
                />
              );
            })}
          </Group>
        )}

        <SectionLabel>Tasks{taskCount ? ` · ${taskCount}` : ""}</SectionLabel>
        {taskCount === 0 ? (
          <Empty>No tasks due</Empty>
        ) : (
          <Group>
            {[...overdue.map((t) => [t, true] as const), ...due.map((t) => [t, false] as const)].map(
              ([t, od]) => (
                <Row
                  key={t.uid}
                  check={
                    <RowCheck
                      checked={t.status === "COMPLETED"}
                      label={t.status === "COMPLETED" ? "Mark incomplete" : "Complete task"}
                      onToggle={() => toggleTodo(t)}
                    />
                  }
                  title={t.summary}
                  meta={todoMeta(t, od)}
                  done={t.status === "COMPLETED"}
                  onClick={() => onEditItem(t)}
                />
              )
            )}
          </Group>
        )}

        <SectionLabel>Journal</SectionLabel>
        <button
          type="button"
          onClick={() => onOpenJournal(daily)}
          className="mx-4 block w-[calc(100%-2rem)] rounded-2xl border border-border bg-surface p-4 text-left active:bg-surface-hover"
        >
          <div className="flex items-center gap-2 text-journal">
            <BookOpen className="h-5 w-5" />
            <span className="text-[15px] font-semibold">Daily journal</span>
          </div>
          <p
            className={`mt-2 line-clamp-3 text-base leading-relaxed ${
              preview ? "text-ink" : "text-ink-faint"
            }`}
          >
            {preview || "Nothing written yet. Tap to start."}
          </p>
        </button>
        {extras.length > 0 && (
          <div className="mt-3">
            <Group>
              {extras.map((j) => (
                <Row
                  key={j.uid}
                  title={j.summary}
                  meta={j.description.trim().split("\n")[0] || "Empty note"}
                  onClick={() => onOpenJournal(j)}
                  trailing={
                    <IconBtn label={`Delete ${j.summary}`} onClick={() => setDeleteTarget(j)}>
                      <Trash2 className="h-5 w-5" />
                    </IconBtn>
                  }
                />
              ))}
            </Group>
          </div>
        )}
      </div>

      <ConfirmDialog
        open={deleteTarget !== null}
        title="Delete this note?"
        message={`"${deleteTarget?.summary ?? ""}" will be deleted. This cannot be undone.`}
        confirmLabel="Delete"
        onCancel={() => setDeleteTarget(null)}
        onConfirm={async () => {
          const t = deleteTarget;
          setDeleteTarget(null);
          if (t) await deleteItem(t.uid);
        }}
      />
      <Fab label="Add" onClick={() => setAddOpen(true)} />
      <AddItemSheet
        open={addOpen}
        onClose={() => setAddOpen(false)}
        onPick={(k) => onCreateItem(k, dateKey)}
      />
    </div>
  );
}
