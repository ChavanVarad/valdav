import React from "react";
import {
  BookOpen,
  Calendar as CalendarIcon,
  CalendarRange,
  Check,
  CheckSquare,
  Plus,
} from "lucide-react";
import type { ComponentKind, NavTab } from "../types";

/* ---------- App bar ---------- */

export function TopBar({
  title,
  subtitle,
  left,
  right,
}: {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  left?: React.ReactNode;
  right?: React.ReactNode;
}) {
  return (
    <header className="sticky top-0 z-10 flex min-h-16 shrink-0 items-center gap-1 bg-bg/95 px-4 backdrop-blur">
      {left}
      <div className="min-w-0 flex-1">
        <h1 className="truncate text-[26px] leading-8 font-bold tracking-tight text-ink">
          {title}
        </h1>
        {subtitle && (
          <p className="truncate text-sm text-ink-muted">{subtitle}</p>
        )}
      </div>
      <div className="-mr-2 flex items-center">{right}</div>
    </header>
  );
}

export function IconBtn({
  label,
  onClick,
  children,
  active,
  disabled,
}: {
  label: string;
  onClick: () => void;
  children: React.ReactNode;
  active?: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition active:bg-surface-hover disabled:opacity-40 ${
        active ? "text-accent" : "text-ink-muted"
      }`}
    >
      {children}
    </button>
  );
}

/* ---------- Lists ---------- */

export function SectionLabel({
  children,
  action,
}: {
  children: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between px-5 pt-7 pb-2">
      <h2 className="text-[13px] font-semibold tracking-wider text-ink-muted uppercase">
        {children}
      </h2>
      {action}
    </div>
  );
}

export function Group({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-4 divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface">
      {children}
    </div>
  );
}

export function Empty({ children }: { children: React.ReactNode }) {
  return (
    <p className="mx-4 rounded-2xl border border-dashed border-border px-4 py-6 text-center text-[15px] text-ink-faint">
      {children}
    </p>
  );
}

/** Round check control: 24px visual, 48px touch target. */
export function RowCheck({
  checked,
  onToggle,
  color = "var(--todo)",
  label,
}: {
  checked: boolean;
  onToggle: () => void;
  color?: string;
  label: string;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={checked}
      onClick={(e) => {
        e.stopPropagation();
        onToggle();
      }}
      className="-ml-3 flex h-12 w-12 shrink-0 items-center justify-center"
    >
      <span
        className={`flex h-6 w-6 items-center justify-center rounded-full border-2 text-white transition ${
          checked ? "border-transparent" : "border-border-strong"
        }`}
        style={checked ? { backgroundColor: color } : undefined}
      >
        {checked && <Check className="h-4 w-4 stroke-[3]" />}
      </span>
    </button>
  );
}

export function Row({
  check,
  title,
  meta,
  done,
  onClick,
  trailing,
}: {
  check?: React.ReactNode;
  title: React.ReactNode;
  meta?: React.ReactNode;
  done?: boolean;
  onClick: () => void;
  trailing?: React.ReactNode;
}) {
  return (
    <div className="flex min-h-16 items-center gap-3 px-4">
      {check}
      <button
        type="button"
        onClick={onClick}
        className="min-w-0 flex-1 py-3 text-left"
      >
        <div
          className={`truncate text-[17px] leading-6 ${
            done ? "text-ink-muted line-through" : "text-ink"
          }`}
        >
          {title}
        </div>
        {meta && (
          <div className="mt-0.5 truncate text-sm text-ink-muted">{meta}</div>
        )}
      </button>
      {trailing}
    </div>
  );
}

/* ---------- Floating action + sheets ---------- */

export function Fab({ onClick, label }: { onClick: () => void; label: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className="absolute right-5 bottom-5 z-20 flex h-14 w-14 items-center justify-center rounded-2xl bg-accent text-white shadow-lg shadow-black/25 active:scale-95"
    >
      <Plus className="h-7 w-7" />
    </button>
  );
}

export function Sheet({
  open,
  onClose,
  title,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title?: string;
  children: React.ReactNode;
}) {
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-end bg-black/50"
      onClick={onClose}
    >
      <div
        className="max-h-[88dvh] w-full overflow-y-auto rounded-t-3xl bg-surface px-3 pt-2 pb-[max(env(safe-area-inset-bottom),1rem)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto mb-1 h-1.5 w-10 rounded-full bg-border-strong" />
        {title && (
          <h2 className="px-3 pt-3 pb-2 text-xl font-semibold text-ink">
            {title}
          </h2>
        )}
        {children}
      </div>
    </div>
  );
}

export function SheetItem({
  icon,
  label,
  hint,
  onClick,
  danger,
}: {
  icon: React.ReactNode;
  label: string;
  hint?: string;
  onClick: () => void;
  danger?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex min-h-16 w-full items-center gap-4 rounded-2xl px-3 text-left active:bg-surface-hover ${
        danger ? "text-danger" : "text-ink"
      }`}
    >
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-surface-2">
        {icon}
      </span>
      <span className="min-w-0">
        <span className="block text-[17px] leading-6">{label}</span>
        {hint && (
          <span className="block text-sm text-ink-muted">{hint}</span>
        )}
      </span>
    </button>
  );
}

export function AddItemSheet({
  open,
  onClose,
  onPick,
}: {
  open: boolean;
  onClose: () => void;
  onPick: (kind: ComponentKind) => void;
}) {
  const pick = (k: ComponentKind) => {
    onClose();
    onPick(k);
  };
  return (
    <Sheet open={open} onClose={onClose} title="Add">
      <SheetItem
        icon={<CalendarIcon className="h-5 w-5 text-event" />}
        label="Event"
        hint="Something at a set time"
        onClick={() => pick("VEVENT")}
      />
      <SheetItem
        icon={<CheckSquare className="h-5 w-5 text-todo" />}
        label="Task"
        hint="Something to get done"
        onClick={() => pick("VTODO")}
      />
      <SheetItem
        icon={<BookOpen className="h-5 w-5 text-journal" />}
        label="Journal note"
        hint="Extra markdown note for the day"
        onClick={() => pick("VJOURNAL")}
      />
    </Sheet>
  );
}

/* ---------- Bottom navigation ---------- */

const NAV: Array<{ id: NavTab; label: string; icon: typeof CalendarRange }> = [
  { id: "agenda", label: "Agenda", icon: CalendarRange },
  { id: "calendar", label: "Calendar", icon: CalendarIcon },
  { id: "tasks", label: "Tasks", icon: CheckSquare },
  { id: "notes", label: "Notes", icon: BookOpen },
];

export function BottomNav({
  active,
  onSelect,
}: {
  active: NavTab;
  onSelect: (t: NavTab) => void;
}) {
  return (
    <nav className="grid shrink-0 grid-cols-4 border-t border-border bg-surface pb-[env(safe-area-inset-bottom)]">
      {NAV.map(({ id, label, icon: Icon }) => {
        const on = active === id;
        return (
          <button
            key={id}
            type="button"
            onClick={() => onSelect(id)}
            aria-current={on ? "page" : undefined}
            className="flex h-16 flex-col items-center justify-center gap-1"
          >
            <span
              className={`flex h-8 w-16 items-center justify-center rounded-full transition ${
                on ? "bg-accent-soft text-accent" : "text-ink-muted"
              }`}
            >
              <Icon className="h-6 w-6" />
            </span>
            <span
              className={`text-xs ${on ? "font-semibold text-ink" : "text-ink-muted"}`}
            >
              {label}
            </span>
          </button>
        );
      })}
    </nav>
  );
}
