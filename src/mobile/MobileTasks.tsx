import React, { useMemo, useState } from "react";
import { Plus } from "lucide-react";
import type { CalItem } from "../types";
import { extractDateKey, formatShortDate, todayKey } from "../lib/dates";
import { useValdav } from "../store/useValdavStore";
import { Empty, Group, Row, RowCheck, TopBar } from "./ui";

type Filter = "active" | "today" | "overdue" | "upcoming" | "completed" | "all";

export function MobileTasks({ onEditItem }: { onEditItem: (item: CalItem) => void }) {
  const { items, resolveTargetCalendarId, saveItem, toggleTodo } = useValdav();
  const [filter, setFilter] = useState<Filter>("active");
  const [title, setTitle] = useState("");
  const today = todayKey();

  const all = useMemo(() => items.filter((i) => i.kind === "VTODO"), [items]);
  const isDone = (t: CalItem) => t.status === "COMPLETED" || t.status === "CANCELLED";
  const dueKey = (t: CalItem) => extractDateKey(t.due) ?? extractDateKey(t.dtstart);

  const match = (t: CalItem, f: Filter) => {
    const k = dueKey(t);
    const done = isDone(t);
    switch (f) {
      case "active": return !done;
      case "today": return !done && k === today;
      case "overdue": return !done && !!k && k < today;
      case "upcoming": return !done && !!k && k > today;
      case "completed": return done;
      default: return true;
    }
  };

  const chips: Array<{ id: Filter; label: string }> = [
    { id: "active", label: "Active" },
    { id: "today", label: "Today" },
    { id: "overdue", label: "Overdue" },
    { id: "upcoming", label: "Upcoming" },
    { id: "completed", label: "Done" },
    { id: "all", label: "All" },
  ];

  const list = useMemo(
    () =>
      all
        .filter((t) => match(t, filter))
        .sort((a, b) => {
          const d = Number(a.status === "COMPLETED") - Number(b.status === "COMPLETED");
          if (d) return d;
          const ak = dueKey(a) ?? "9999";
          const bk = dueKey(b) ?? "9999";
          return ak.localeCompare(bk) || b.updated_at.localeCompare(a.updated_at);
        }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [all, filter, today]
  );

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = title.trim();
    if (!text) return;
    const nowIso = new Date().toISOString();
    await saveItem({
      uid: `vtodo-${crypto.randomUUID()}@valdav.local`,
      calendar_id: resolveTargetCalendarId("VTODO"),
      kind: "VTODO",
      summary: text,
      description: "",
      location: null,
      dtstart: null,
      dtend: null,
      due: filter === "today" ? today : null,
      all_day: filter === "today",
      status: "NEEDS-ACTION",
      priority: 0,
      percent_complete: 0,
      completed_at: null,
      categories: [],
      rrule: null,
      is_daily_default: false,
      journal_date: null,
      raw_ical: null,
      etag: null,
      href: null,
      sync_status: "local",
      created_at: nowIso,
      updated_at: nowIso,
    });
    setTitle("");
  };

  const active = all.filter((t) => !isDone(t)).length;

  return (
    <div className="h-full overflow-y-auto pb-8">
      <TopBar title="Tasks" subtitle={`${active} to do`} />

      <form onSubmit={add} className="mx-4 mt-1 flex items-center gap-2">
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Add a task"
          enterKeyHint="done"
          className="h-14 min-w-0 flex-1 rounded-2xl border border-border bg-surface px-4 text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none"
        />
        <button
          type="submit"
          disabled={!title.trim()}
          aria-label="Add task"
          className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-todo text-white disabled:opacity-40"
        >
          <Plus className="h-6 w-6" />
        </button>
      </form>

      <div className="no-scrollbar mt-4 flex gap-2 overflow-x-auto px-4 pb-1">
        {chips.map((c) => {
          const on = filter === c.id;
          return (
            <button
              key={c.id}
              type="button"
              onClick={() => setFilter(c.id)}
              className={`h-10 shrink-0 rounded-full px-4 text-[15px] font-medium ${
                on ? "bg-todo text-white" : "bg-surface-2 text-ink-muted"
              }`}
            >
              {c.label}
            </button>
          );
        })}
      </div>

      <div className="mt-5">
        {list.length === 0 ? (
          <Empty>Nothing here</Empty>
        ) : (
          <Group>
            {list.map((t) => {
              const k = dueKey(t);
              const done = t.status === "COMPLETED";
              const overdue = !isDone(t) && !!k && k < today;
              const bits: React.ReactNode[] = [];
              if (k)
                bits.push(
                  <span key="d" className={overdue ? "font-medium text-danger" : k === today ? "text-todo" : ""}>
                    {k === today ? "Today" : formatShortDate(k)}
                  </span>
                );
              if (t.priority >= 1 && t.priority <= 4) bits.push("High");
              if (t.priority === 5) bits.push("Medium");
              if (t.categories.length) bits.push(t.categories.map((c) => `#${c}`).join(" "));
              return (
                <Row
                  key={t.uid}
                  check={
                    <RowCheck
                      checked={done}
                      label={done ? "Mark incomplete" : "Complete task"}
                      onToggle={() => toggleTodo(t)}
                    />
                  }
                  title={t.summary}
                  meta={bits.length ? bits.flatMap((b, i) => (i ? [" · ", b] : [b])) : undefined}
                  done={done}
                  onClick={() => onEditItem(t)}
                />
              );
            })}
          </Group>
        )}
      </div>
    </div>
  );
}
