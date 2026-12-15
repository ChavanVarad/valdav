import React, { useMemo, useState } from "react";
import {
  Calendar as CalendarIcon,
  Check,
  Flag,
  Plus,
  Search,
} from "lucide-react";
import type { CalItem } from "../types";
import {
  extractDateKey,
  formatShortDate,
  todayKey,
} from "../lib/dates";
import { useValdav } from "../store/useValdavStore";

interface TasksViewProps {
  onEditItem: (item: CalItem) => void;
}

type TaskFilter = "active" | "today" | "overdue" | "upcoming" | "completed" | "all";
type TaskSort = "due" | "priority" | "updated";

export function TasksView({ onEditItem }: TasksViewProps) {
  const { items, resolveTargetCalendarId, saveItem, toggleTodo } = useValdav();
  const [filter, setFilter] = useState<TaskFilter>("active");
  const [sortBy, setSortBy] = useState<TaskSort>("due");
  const [search, setSearch] = useState("");
  const [quickTitle, setQuickTitle] = useState("");
  const [quickDue, setQuickDue] = useState("");
  const [quickPriority, setQuickPriority] = useState(0);

  const today = todayKey();

  const allTodos = useMemo(
    () => items.filter((item) => item.kind === "VTODO"),
    [items]
  );

  const counts = useMemo(() => {
    let active = 0;
    let dueToday = 0;
    let overdue = 0;
    let upcoming = 0;
    let completed = 0;
    for (const t of allTodos) {
      const done = t.status === "COMPLETED" || t.status === "CANCELLED";
      const dk = extractDateKey(t.due) ?? extractDateKey(t.dtstart);
      if (done) {
        completed++;
      } else {
        active++;
        if (dk === today) dueToday++;
        else if (dk && dk < today) overdue++;
        else if (dk && dk > today) upcoming++;
      }
    }
    return { active, today: dueToday, overdue, upcoming, completed, all: allTodos.length };
  }, [allTodos, today]);

  const filteredTodos = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = allTodos.filter((t) => {
      const done = t.status === "COMPLETED" || t.status === "CANCELLED";
      const dk = extractDateKey(t.due) ?? extractDateKey(t.dtstart);
      if (filter === "active" && done) return false;
      if (filter === "completed" && !done) return false;
      if (filter === "today" && (done || dk !== today)) return false;
      if (filter === "overdue" && (done || !dk || dk >= today)) return false;
      if (filter === "upcoming" && (done || !dk || dk <= today)) return false;

      if (q) {
        const hay = `${t.summary} ${t.description} ${t.categories.join(" ")}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    return list.sort((a, b) => {
      const aDone = a.status === "COMPLETED" ? 1 : 0;
      const bDone = b.status === "COMPLETED" ? 1 : 0;
      if (aDone !== bDone) return aDone - bDone;

      if (sortBy === "due") {
        const ad = extractDateKey(a.due) ?? "9999-99-99";
        const bd = extractDateKey(b.due) ?? "9999-99-99";
        if (ad !== bd) return ad.localeCompare(bd);
      } else if (sortBy === "priority") {
        const ap = a.priority === 0 ? 99 : a.priority;
        const bp = b.priority === 0 ? 99 : b.priority;
        if (ap !== bp) return ap - bp;
      }
      return b.updated_at.localeCompare(a.updated_at);
    });
  }, [allTodos, filter, sortBy, search, today]);

  const handleQuickAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = quickTitle.trim();
    if (!title) return;
    const nowIso = new Date().toISOString();
    const item: CalItem = {
      uid: `vtodo-${crypto.randomUUID()}@valdav.local`,
      calendar_id: resolveTargetCalendarId("VTODO"),
      kind: "VTODO",
      summary: title,
      description: "",
      location: null,
      dtstart: null,
      dtend: null,
      due: quickDue || (filter === "today" ? today : null),
      all_day: Boolean(quickDue),
      status: "NEEDS-ACTION",
      priority: quickPriority,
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
    };
    await saveItem(item);
    setQuickTitle("");
    setQuickDue("");
    setQuickPriority(0);
  };

  const tabs: Array<{ id: TaskFilter; label: string; count: number }> = [
    { id: "active", label: "Active", count: counts.active },
    { id: "today", label: "Today", count: counts.today },
    { id: "overdue", label: "Overdue", count: counts.overdue },
    { id: "upcoming", label: "Upcoming", count: counts.upcoming },
    { id: "completed", label: "Completed", count: counts.completed },
    { id: "all", label: "All", count: counts.all },
  ];

  return (
    <div className="mx-auto flex h-full w-full max-w-4xl flex-col px-4 pt-5 pb-24 sm:px-8 sm:pt-7 sm:pb-10">
      <header className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-ink sm:text-3xl">
            Tasks
          </h1>
          <p className="text-xs text-ink-muted">
            VTODO items · {counts.active} active, {counts.completed} completed
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-ink-faint" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search tasks..."
              className="w-40 rounded-xl border border-border bg-surface py-1.5 pr-3 pl-8 text-xs text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none sm:w-52"
            />
          </div>
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as TaskSort)}
            className="rounded-xl border border-border bg-surface px-2.5 py-1.5 text-xs text-ink-muted focus:border-accent focus:outline-none"
          >
            <option value="due">Sort: Due date</option>
            <option value="priority">Sort: Priority</option>
            <option value="updated">Sort: Recent</option>
          </select>
        </div>
      </header>

      {/* Quick Add VTODO bar */}
      <form
        onSubmit={handleQuickAdd}
        className="mb-4 flex flex-wrap items-center gap-2 rounded-2xl border border-border bg-surface p-2 shadow-xs"
      >
        <input
          type="text"
          value={quickTitle}
          onChange={(e) => setQuickTitle(e.target.value)}
          placeholder="Add a task..."
          className="min-w-[160px] flex-1 bg-transparent px-2.5 py-1.5 text-sm text-ink placeholder:text-ink-faint focus:outline-none"
        />
        <input
          type="date"
          value={quickDue}
          onChange={(e) => setQuickDue(e.target.value)}
          aria-label="Due date"
          className="rounded-lg border border-border bg-bg px-2 py-1.5 text-xs text-ink-muted focus:border-accent focus:outline-none"
        />
        <select
          value={quickPriority}
          onChange={(e) => setQuickPriority(Number(e.target.value))}
          aria-label="Priority"
          className="rounded-lg border border-border bg-bg px-2 py-1.5 text-xs text-ink-muted focus:border-accent focus:outline-none"
        >
          <option value={0}>Priority</option>
          <option value={1}>High</option>
          <option value={5}>Medium</option>
          <option value={9}>Low</option>
        </select>
        <button
          type="submit"
          disabled={!quickTitle.trim()}
          className="inline-flex items-center gap-1 rounded-xl bg-todo px-3.5 py-1.5 text-xs font-semibold text-white transition hover:opacity-90 disabled:opacity-40"
        >
          <Plus className="h-3.5 w-3.5" />
          Add
        </button>
      </form>

      {/* Filter pills */}
      <div className="mb-4 flex gap-1.5 overflow-x-auto pb-1">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setFilter(t.id)}
            className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition ${
              filter === t.id
                ? "bg-todo text-white shadow-xs"
                : "border border-border bg-surface text-ink-muted hover:bg-surface-hover hover:text-ink"
            }`}
          >
            <span>{t.label}</span>
            <span
              className={`rounded-full px-1.5 py-0.2 text-[10px] ${
                filter === t.id ? "bg-white/20 text-white" : "bg-surface-2 text-ink-faint"
              }`}
            >
              {t.count}
            </span>
          </button>
        ))}
      </div>

      {/* Task list */}
      <div className="flex-1 space-y-2 overflow-y-auto pr-0.5">
        {filteredTodos.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-border bg-surface/50 px-6 py-12 text-center text-sm text-ink-faint">
            No tasks match this view.
          </div>
        ) : (
          filteredTodos.map((todo) => {
            const done = todo.status === "COMPLETED";
            const dueKey = extractDateKey(todo.due);
            const isOverdue = Boolean(!done && dueKey && dueKey < today);

            return (
              <div
                key={todo.uid}
                className={`flex items-start gap-3 rounded-xl border bg-surface px-4 py-3 transition hover:border-border-strong ${
                  isOverdue ? "border-danger/40" : "border-border"
                } ${done ? "opacity-60" : ""}`}
              >
                <button
                  type="button"
                  onClick={() => toggleTodo(todo)}
                  className={`mt-0.5 hit flex h-6 w-6 shrink-0 items-center justify-center rounded-md border transition ${
                    done
                      ? "border-todo bg-todo text-white"
                      : "border-border-strong bg-bg hover:border-todo"
                  }`}
                >
                  {done && <Check className="h-3.5 w-3.5 stroke-[2.5]" />}
                </button>

                <button
                  type="button"
                  onClick={() => onEditItem(todo)}
                  className="min-w-0 flex-1 text-left"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`text-sm font-medium ${
                        done ? "text-ink-muted line-through" : "text-ink"
                      }`}
                    >
                      {todo.summary}
                    </span>
                    {todo.status === "IN-PROCESS" && (
                      <span className="rounded-full bg-accent-soft px-2 py-0.5 text-[10px] font-semibold text-accent">
                        In progress
                      </span>
                    )}
                    {todo.priority >= 1 && todo.priority <= 4 && (
                      <span className="inline-flex items-center gap-0.5 rounded-full bg-danger-soft px-1.5 py-0.5 text-[10px] font-semibold text-danger">
                        <Flag className="h-2.5 w-2.5" /> High
                      </span>
                    )}
                    {todo.priority === 5 && (
                      <span className="inline-flex items-center gap-0.5 rounded-full bg-journal-soft px-1.5 py-0.5 text-[10px] font-semibold text-journal">
                        <Flag className="h-2.5 w-2.5" /> Med
                      </span>
                    )}
                  </div>

                  {todo.description.trim() && (
                    <p className="mt-0.5 line-clamp-1 text-xs text-ink-muted">
                      {todo.description}
                    </p>
                  )}

                  <div className="mt-1.5 flex flex-wrap items-center gap-3 text-[11px] text-ink-faint">
                    {dueKey && (
                      <span
                        className={`inline-flex items-center gap-1 ${
                          isOverdue
                            ? "font-semibold text-danger"
                            : dueKey === today
                              ? "font-medium text-todo"
                              : ""
                        }`}
                      >
                        <CalendarIcon className="h-3 w-3" />
                        {dueKey === today ? "Today" : formatShortDate(dueKey)}
                      </span>
                    )}
                    {todo.percent_complete > 0 && todo.percent_complete < 100 && (
                      <span className="inline-flex items-center gap-1.5">
                        <span className="h-1.5 w-14 overflow-hidden rounded-full bg-surface-2">
                          <span
                            className="block h-full bg-todo"
                            style={{ width: `${todo.percent_complete}%` }}
                          />
                        </span>
                        {todo.percent_complete}%
                      </span>
                    )}
                    {todo.categories.map((c) => (
                      <span key={c}>#{c}</span>
                    ))}
                  </div>
                </button>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
