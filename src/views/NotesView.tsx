import { useEffect, useMemo, useRef, useState } from "react";
import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Eye,
  Maximize2,
  Minimize2,
  PanelLeft,
  PenLine,
  Plus,
  Search,
  Sparkles,
  FolderInput,
  Trash2,
} from "lucide-react";
import type { CalItem } from "../types";
import {
  addDays,
  dailyJournalUid,
  formatDayHeader,
  formatHumanDate,
  formatShortDate,
  todayKey,
} from "../lib/dates";
import { useValdav } from "../store/useValdavStore";
import { LiveMarkdownEditor } from "../components/LiveMarkdownEditor";
import { MarkdownPreview } from "../components/MarkdownPreview";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { MoveDialog } from "../components/MoveDialog";

interface NotesViewProps {
  activeDateKey: string;
  activeJournalUid: string | null;
  focusMode: boolean;
  onToggleFocusMode: () => void;
  onSelectJournal: (dateKey: string, uid: string) => void;
}

export function NotesView({
  activeDateKey,
  activeJournalUid,
  focusMode,
  onToggleFocusMode,
  onSelectJournal,
}: NotesViewProps) {
  const {
    items,
    resolveTargetCalendarId,
    saveItem,
    deleteItem,
    getDailyJournal,
    getJournalsForDate,
  } = useValdav();

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [moveOpen, setMoveOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [readingMode, setReadingMode] = useState(false);
  const [search, setSearch] = useState("");
  const [saveState, setSaveState] = useState<"saved" | "saving" | "draft">("saved");

  // Resolve the active VJOURNAL (defaults to the day's presumed default VJOURNAL!)
  const activeJournal = useMemo<CalItem>(() => {
    if (activeJournalUid) {
      const exact = items.find(
        (i) => i.kind === "VJOURNAL" && i.uid === activeJournalUid
      );
      if (exact) return exact;
    }
    return getDailyJournal(activeDateKey);
  }, [activeJournalUid, activeDateKey, items, getDailyJournal]);

  const [titleDraft, setTitleDraft] = useState(activeJournal.summary);
  const [bodyDraft, setBodyDraft] = useState(activeJournal.description);
  const saveTimerRef = useRef<number | null>(null);
  const latestJournalRef = useRef(activeJournal);
  latestJournalRef.current = activeJournal;

  // Reset local editor buffers cleanly when switching journals/days
  useEffect(() => {
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    setTitleDraft(activeJournal.summary);
    setBodyDraft(activeJournal.description);
    setSaveState(activeJournal._virtual ? "draft" : "saved");
  }, [activeJournal.uid, activeDateKey]);

  const scheduleSave = (nextTitle: string, nextBody: string) => {
    const target = latestJournalRef.current;
    // Avoid persisting completely untouched empty virtual daily journals
    if (target._virtual && !nextBody.trim() && nextTitle === target.summary) {
      setSaveState("draft");
      return;
    }
    setSaveState("saving");
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(async () => {
      const current = latestJournalRef.current;
      await saveItem({
        ...current,
        _virtual: undefined,
        summary: nextTitle.trim() || formatHumanDate(current.journal_date || activeDateKey),
        description: nextBody,
        dtstart: current.journal_date || activeDateKey,
        journal_date: current.journal_date || activeDateKey,
        status: nextBody.trim() ? "FINAL" : "DRAFT",
      });
      setSaveState("saved");
    }, 350);
  };

  useEffect(() => {
    return () => {
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    };
  }, []);

  const dayJournals = useMemo(
    () => getJournalsForDate(activeDateKey),
    [getJournalsForDate, activeDateKey]
  );

  // Past/all persisted VJOURNALs for browsing in the drawer
  const allSavedJournals = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items
      .filter((i) => i.kind === "VJOURNAL")
      .filter((i) => {
        if (!q) return true;
        return (
          i.summary.toLowerCase().includes(q) ||
          i.description.toLowerCase().includes(q) ||
          (i.journal_date ?? "").includes(q)
        );
      })
      .sort((a, b) =>
        (b.journal_date || b.updated_at).localeCompare(
          a.journal_date || a.updated_at
        )
      );
  }, [items, search]);

  const handleStepDay = (delta: number) => {
    const nextDate = addDays(activeDateKey, delta);
    onSelectJournal(nextDate, dailyJournalUid(nextDate));
  };

  const handleJumpToday = () => {
    const t = todayKey();
    onSelectJournal(t, dailyJournalUid(t));
  };

  const handleCreateAdditionalNote = async () => {
    const nowIso = new Date().toISOString();
    const extra: CalItem = {
      uid: `vjournal-${crypto.randomUUID()}@valdav.local`,
      calendar_id: resolveTargetCalendarId("VJOURNAL"),
      kind: "VJOURNAL",
      summary: "Untitled Note",
      description: "",
      location: null,
      dtstart: activeDateKey,
      dtend: null,
      due: null,
      all_day: true,
      status: "DRAFT",
      priority: 0,
      percent_complete: 0,
      completed_at: null,
      categories: [],
      rrule: null,
      is_daily_default: false,
      journal_date: activeDateKey,
      raw_ical: null,
      etag: null,
      href: null,
      sync_status: "local",
      created_at: nowIso,
      updated_at: nowIso,
    };
    const saved = await saveItem(extra);
    onSelectJournal(activeDateKey, saved.uid);
    setReadingMode(false);
  };

  // The day's default journal can't be removed (every day has one), so it is
  // cleared instead; any other note is deleted.
  const handleDeleteCurrent = async () => {
    setConfirmOpen(false);
    if (activeJournal._virtual) return;
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    if (activeJournal.is_daily_default) {
      const day = activeJournal.journal_date || activeDateKey;
      setTitleDraft(formatHumanDate(day));
      setBodyDraft("");
      await saveItem({
        ...activeJournal,
        summary: formatHumanDate(day),
        description: "",
        status: "DRAFT",
      });
      setSaveState("saved");
      return;
    }
    await deleteItem(activeJournal.uid);
    onSelectJournal(activeDateKey, dailyJournalUid(activeDateKey));
  };

  const wordCount = useMemo(() => {
    const trimmed = bodyDraft.trim();
    if (!trimmed) return 0;
    return trimmed.split(/\s+/).length;
  }, [bodyDraft]);

  const isToday = activeDateKey === todayKey();

  return (
    <div className="relative flex h-full w-full overflow-hidden bg-bg">
      {/* Collapsible Notes Drawer */}
      {drawerOpen && (
        <>
          <div
            className="fixed inset-0 z-20 bg-black/30 md:hidden"
            onClick={() => setDrawerOpen(false)}
          />
          <aside className="fixed inset-y-0 left-0 z-30 flex w-72 flex-col border-r border-border bg-surface shadow-xl md:static md:z-auto md:shadow-none">
            <div className="border-b border-border p-3.5">
              <div className="mb-2.5 flex items-center justify-between">
                <span className="text-xs font-semibold tracking-wider text-ink-muted uppercase">
                  Journals
                </span>
                <button
                  type="button"
                  onClick={handleCreateAdditionalNote}
                  className="inline-flex items-center gap-1 rounded-lg bg-journal-soft px-2 py-1 text-[11px] font-semibold text-journal hover:opacity-85"
                >
                  <Plus className="h-3 w-3" /> New Note
                </button>
              </div>
              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-ink-faint" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search journals..."
                  className="w-full rounded-lg border border-border bg-bg py-1.5 pr-2.5 pl-8 text-xs text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none"
                />
              </div>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto p-3">
              {/* Selected Day's entries */}
              <div>
                <div className="mb-1.5 px-1 text-[10px] font-semibold tracking-wider text-ink-faint uppercase">
                  {formatDayHeader(activeDateKey)} ({activeDateKey})
                </div>
                <div className="space-y-1">
                  {dayJournals.map((j) => {
                    const selected = j.uid === activeJournal.uid;
                    return (
                      <button
                        key={j.uid}
                        type="button"
                        onClick={() => {
                          onSelectJournal(activeDateKey, j.uid);
                          setDrawerOpen(false);
                        }}
                        className={`flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left transition ${
                          selected
                            ? "bg-journal-soft text-journal"
                            : "text-ink hover:bg-surface-hover"
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate text-xs font-semibold">
                              {j.is_daily_default ? "Daily Journal" : j.summary}
                            </span>
                            {j.is_daily_default && (
                              <Sparkles className="h-3 w-3 shrink-0 text-journal" />
                            )}
                          </div>
                          <p className="truncate text-[11px] text-ink-faint">
                            {j.description.trim().split("\n")[0] ||
                              (j._virtual ? "Default daily entry" : "Empty")}
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* All saved VJOURNALs */}
              <div>
                <div className="mb-1.5 px-1 text-[10px] font-semibold tracking-wider text-ink-faint uppercase">
                  Archive ({allSavedJournals.length})
                </div>
                {allSavedJournals.length === 0 ? (
                  <p className="px-1 text-xs text-ink-faint">
                    Saved journals appear here as you write.
                  </p>
                ) : (
                  <div className="space-y-1">
                    {allSavedJournals.map((j) => {
                      const dk = j.journal_date || activeDateKey;
                      const selected = j.uid === activeJournal.uid;
                      return (
                        <button
                          key={j.uid}
                          type="button"
                          onClick={() => {
                            onSelectJournal(dk, j.uid);
                            setDrawerOpen(false);
                          }}
                          className={`block w-full rounded-xl px-2.5 py-2 text-left transition ${
                            selected
                              ? "bg-surface-2 text-ink"
                              : "text-ink-muted hover:bg-surface-hover hover:text-ink"
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate text-xs font-medium text-ink">
                              {j.summary}
                            </span>
                            <span className="shrink-0 text-[10px] text-ink-faint">
                              {formatShortDate(dk)}
                            </span>
                          </div>
                          <p className="truncate text-[11px] text-ink-faint">
                            {j.description.trim().split("\n")[0] || "Empty"}
                          </p>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </aside>
        </>
      )}

      {/* Main Distraction-Free Writing Surface */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Minimal, quiet top bar */}
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 px-3 py-2 sm:px-6 sm:py-3">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setDrawerOpen((o) => !o)}
              title="Toggle journals list"
              className={`rounded-lg p-1.5 transition ${
                drawerOpen
                  ? "bg-surface-2 text-ink"
                  : "text-ink-faint hover:bg-surface-hover hover:text-ink"
              }`}
            >
              <PanelLeft className="h-4 w-4" />
            </button>

            {/* Day stepper */}
            <div className="flex items-center rounded-lg border border-border/70 bg-surface/70 p-0.5">
              <button
                type="button"
                onClick={() => handleStepDay(-1)}
                className="rounded-md p-1 text-ink-muted hover:bg-surface-hover hover:text-ink"
                aria-label="Previous day journal"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <input
                type="date"
                value={activeDateKey}
                onChange={(e) => {
                  if (e.target.value) {
                    onSelectJournal(e.target.value, dailyJournalUid(e.target.value));
                  }
                }}
                aria-label="Jump to journal date"
                className="cursor-pointer bg-transparent px-1.5 text-xs font-medium text-ink focus:outline-none"
              />
              <button
                type="button"
                onClick={() => handleStepDay(1)}
                className="rounded-md p-1 text-ink-muted hover:bg-surface-hover hover:text-ink"
                aria-label="Next day journal"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>

            {!isToday && (
              <button
                type="button"
                onClick={handleJumpToday}
                className="rounded-lg px-2 py-1 text-xs font-medium text-journal hover:bg-journal-soft"
              >
                Today
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            <span className="hidden text-[11px] text-ink-faint sm:inline">
              {saveState === "saving"
                ? "Saving..."
                : saveState === "draft"
                  ? "Daily journal ready"
                  : `Saved · ${wordCount}w`}
            </span>

            <button
              type="button"
              onClick={handleCreateAdditionalNote}
              title="Create another VJOURNAL note for this day"
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-medium text-ink-muted hover:bg-surface-hover hover:text-ink"
            >
              <Plus className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">New</span>
            </button>

            <button
              type="button"
              onClick={() => setReadingMode((r) => !r)}
              title={readingMode ? "Switch to Live Edit" : "Switch to Reading View"}
              className="rounded-lg p-1.5 text-ink-muted hover:bg-surface-hover hover:text-ink"
            >
              {readingMode ? (
                <PenLine className="h-4 w-4 text-journal" />
              ) : (
                <Eye className="h-4 w-4" />
              )}
            </button>

            <button
              type="button"
              onClick={onToggleFocusMode}
              title={focusMode ? "Exit distraction-free mode" : "Distraction-free focus mode"}
              className="rounded-lg p-1.5 text-ink-muted hover:bg-surface-hover hover:text-ink"
            >
              {focusMode ? (
                <Minimize2 className="h-4 w-4 text-accent" />
              ) : (
                <Maximize2 className="h-4 w-4" />
              )}
            </button>

            {!activeJournal._virtual && (
              <>
                <button
                  type="button"
                  onClick={() => setMoveOpen(true)}
                  title="Move this note to another calendar"
                  className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-medium text-ink-muted hover:bg-surface-hover hover:text-ink"
                >
                  <FolderInput className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Move</span>
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmOpen(true)}
                  title={
                    activeJournal.is_daily_default
                      ? "Clear this day's journal"
                      : "Delete this note"
                  }
                  className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-medium text-danger hover:bg-danger-soft"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">
                    {activeJournal.is_daily_default ? "Clear" : "Delete"}
                  </span>
                </button>
              </>
            )}
          </div>
        </div>

        {/* If this day has multiple journals, show subtle pill switcher */}
        {dayJournals.length > 1 && (
          <div className="mx-auto flex w-full max-w-3xl items-center gap-1.5 overflow-x-auto px-6 pb-2">
            {dayJournals.map((j) => {
              const selected = j.uid === activeJournal.uid;
              return (
                <button
                  key={j.uid}
                  type="button"
                  onClick={() => onSelectJournal(activeDateKey, j.uid)}
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
                    selected
                      ? "bg-journal-soft text-journal ring-1 ring-journal/30"
                      : "bg-surface-2 text-ink-muted hover:text-ink"
                  }`}
                >
                  <BookOpen className="h-3 w-3" />
                  {j.is_daily_default ? "Daily Journal" : j.summary}
                </button>
              );
            })}
          </div>
        )}

        {/* Centered calm writing canvas */}
        <div className="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col px-6 pt-3 pb-24 sm:px-10 sm:pt-6 sm:pb-8">
          <div className="mb-2 flex items-center gap-2">
            <span className="inline-flex items-center gap-1 rounded-full bg-journal-soft px-2 py-0.5 text-[10px] font-semibold tracking-wide text-journal uppercase">
              {activeJournal.is_daily_default ? "Daily VJOURNAL" : "VJOURNAL"}
            </span>
            <span className="text-xs text-ink-faint">
              {activeDateKey}
            </span>
          </div>

          <input
            type="text"
            value={titleDraft}
            onChange={(e) => {
              const next = e.target.value;
              setTitleDraft(next);
              scheduleSave(next, bodyDraft);
            }}
            placeholder={formatHumanDate(activeDateKey)}
            className="mb-3 w-full bg-transparent text-2xl font-bold tracking-tight text-ink placeholder:text-ink-faint/60 focus:outline-none sm:text-3xl"
          />

          <div className="min-h-0 flex-1 overflow-hidden">
            {readingMode ? (
              <div className="h-full overflow-y-auto pb-16">
                {bodyDraft.trim() ? (
                  <MarkdownPreview markdown={bodyDraft} />
                ) : (
                  <p className="text-sm italic text-ink-faint">
                    Nothing written yet. Switch to Edit mode to write.
                  </p>
                )}
              </div>
            ) : (
              <LiveMarkdownEditor
                docKey={`${activeJournal.uid}::${activeDateKey}`}
                value={bodyDraft}
                onChange={(next) => {
                  setBodyDraft(next);
                  scheduleSave(titleDraft, next);
                }}
                placeholder="Write freely in Markdown... (# headings, **bold**, - [ ] checkboxes, > quotes)"
                autoFocus
              />
            )}
          </div>
        </div>
      </div>
      <ConfirmDialog
        open={confirmOpen}
        title={activeJournal.is_daily_default ? "Clear this day's journal?" : "Delete this note?"}
        message={
          activeJournal.is_daily_default
            ? "The text of this day's journal will be erased. Every day always has a journal, so it stays available to write in again."
            : `"${activeJournal.summary}" will be deleted. This cannot be undone.`
        }
        confirmLabel={activeJournal.is_daily_default ? "Clear" : "Delete"}
        onCancel={() => setConfirmOpen(false)}
        onConfirm={handleDeleteCurrent}
      />
      <MoveDialog open={moveOpen} item={activeJournal} onClose={() => setMoveOpen(false)} />
    </div>
  );
}
