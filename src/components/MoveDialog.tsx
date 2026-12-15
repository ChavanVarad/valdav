import { useEffect, useState } from "react";
import { Check } from "lucide-react";
import type { CalItem } from "../types";
import { useValdav } from "../store/useValdavStore";
import { errorText } from "../lib/errors";

interface Props {
  open: boolean;
  item: CalItem | null;
  onClose: () => void;
}

/** Lets the user move an item to another (writable, compatible) calendar. */
export function MoveDialog({ open, item, onClose }: Props) {
  const { calendars, pickableCalendars, moveItem } = useValdav();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setError(null);
      setBusyId(null);
    }
  }, [open]);

  if (!open || !item) return null;

  const current = calendars.find((c) => c.id === item.calendar_id);
  const options = pickableCalendars(item.kind, item.calendar_id);

  const move = async (targetId: string) => {
    setBusyId(targetId);
    setError(null);
    try {
      await moveItem(item.uid, targetId);
      onClose();
    } catch (err) {
      setError(errorText(err, "Could not move the item."));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-end justify-center bg-black/55 sm:items-center sm:p-6"
      onClick={(e) => {
        e.stopPropagation();
        onClose();
      }}
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Move to calendar"
        className="max-h-[80dvh] w-full max-w-md overflow-y-auto rounded-t-3xl bg-surface p-4 pb-[max(env(safe-area-inset-bottom),1rem)] shadow-2xl sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className="px-2 pt-1 text-xl font-semibold text-ink">Move to calendar</h2>
        <p className="px-2 pb-3 text-sm text-ink-muted">
          &ldquo;{item.summary}&rdquo; is in <strong>{current?.name ?? "unknown"}</strong>.
        </p>

        {error && (
          <p className="mx-2 mb-3 rounded-xl bg-danger-soft px-3 py-2 text-sm whitespace-pre-line text-danger">
            {error}
          </p>
        )}

        {options.length === 0 ? (
          <p className="px-2 py-4 text-[15px] text-ink-faint">
            No other writable calendar accepts this kind of item.
          </p>
        ) : (
          options.map((c) => {
            const here = c.id === item.calendar_id;
            return (
              <button
                key={c.id}
                type="button"
                disabled={here || busyId !== null}
                onClick={() => move(c.id)}
                className="flex min-h-14 w-full items-center gap-3 rounded-2xl px-2 text-left active:bg-surface-hover disabled:opacity-60"
              >
                <span className="h-3.5 w-3.5 shrink-0 rounded-full" style={{ backgroundColor: c.color }} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[16px] text-ink">{c.name}</span>
                  <span className="block text-xs text-ink-muted">
                    {c.source_type === "caldav" ? "Server (CalDAV)" : "On this device only"}
                  </span>
                </span>
                {here && <Check className="h-5 w-5 text-accent" />}
                {busyId === c.id && <span className="text-sm text-ink-muted">Moving…</span>}
              </button>
            );
          })
        )}

        <button
          type="button"
          onClick={onClose}
          className="mt-2 h-12 w-full rounded-full text-[15px] font-medium text-ink-muted active:bg-surface-hover"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}
