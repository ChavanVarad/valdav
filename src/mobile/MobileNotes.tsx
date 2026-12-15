import { useEffect, useMemo, useRef, useState } from "react";
import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Eye,
  FolderInput,
  List,
  MoreVertical,
  PenLine,
  Plus,
  Search,
  Trash2,
} from "lucide-react";
import type { CalItem } from "../types";
import {
  addDays,
  dailyJournalUid,
  formatDayHeader,
  formatHumanDate,
  formatShortDate,
} from "../lib/dates";
import { useValdav } from "../store/useValdavStore";
import { LiveMarkdownEditor } from "../components/LiveMarkdownEditor";
import { MarkdownPreview } from "../components/MarkdownPreview";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { MoveDialog } from "../components/MoveDialog";
import { IconBtn, Sheet, SheetItem } from "./ui";

interface Props {
  activeDateKey: string;
  activeJournalUid: string | null;
  onSelectJournal: (dateKey: string, uid: string) => void;
}

export function MobileNotes({ activeDateKey, activeJournalUid, onSelectJournal }: Props) {
  const { items, resolveTargetCalendarId, saveItem, deleteItem, getDailyJournal, getJournalsForDate } =
    useValdav();

  const [sheetOpen, setSheetOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [moveOpen, setMoveOpen] = useState(false);
  const [reading, setReading] = useState(false);
  const [search, setSearch] = useState("");
  const [saveState, setSaveState] = useState<"saved" | "saving" | "draft">("saved");

  const journal = useMemo<CalItem>(() => {
    if (activeJournalUid) {
      const hit = items.find((i) => i.kind === "VJOURNAL" && i.uid === activeJournalUid);
      if (hit) return hit;
    }
    return getDailyJournal(activeDateKey);
  }, [activeJournalUid, activeDateKey, items, getDailyJournal]);

  const [titleDraft, setTitleDraft] = useState(journal.summary);
  const [bodyDraft, setBodyDraft] = useState(journal.description);
  const timer = useRef<number | null>(null);
  const pending = useRef<{ title: string; body: string } | null>(null);
  const latest = useRef(journal);
  latest.current = journal;

  const persist = async (title: string, body: string) => {
    const cur = latest.current;
    const day = cur.journal_date || activeDateKey;
    await saveItem({
      ...cur,
      _virtual: undefined,
      summary: title.trim() || formatHumanDate(day),
      description: body,
      dtstart: day,
      journal_date: day,
      status: body.trim() ? "FINAL" : "DRAFT",
    });
  };

  // Reset buffers when switching journal/day
  useEffect(() => {
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = null;
    pending.current = null;
    setTitleDraft(journal.summary);
    setBodyDraft(journal.description);
    setSaveState(journal._virtual ? "draft" : "saved");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [journal.uid, activeDateKey]);

  // Flush unsaved edits when leaving the screen
  useEffect(
    () => () => {
      if (timer.current) window.clearTimeout(timer.current);
      const p = pending.current;
      if (p) void persist(p.title, p.body);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  const schedule = (title: string, body: string) => {
    const cur = latest.current;
    if (cur._virtual && !body.trim() && title === cur.summary) {
      setSaveState("draft");
      return;
    }
    pending.current = { title, body };
    setSaveState("saving");
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(async () => {
      pending.current = null;
      await persist(title, body);
      setSaveState("saved");
    }, 400);
  };

  const flushNow = async () => {
    if (timer.current) window.clearTimeout(timer.current);
    const p = pending.current;
    pending.current = null;
    if (p) await persist(p.title, p.body);
  };

  const go = async (dateKey: string, uid: string) => {
    await flushNow();
    onSelectJournal(dateKey, uid);
  };

  const dayJournals = useMemo(() => getJournalsForDate(activeDateKey), [getJournalsForDate, activeDateKey]);
  const archive = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items
      .filter((i) => i.kind === "VJOURNAL")
      .filter(
        (i) =>
          !q ||
          i.summary.toLowerCase().includes(q) ||
          i.description.toLowerCase().includes(q) ||
          (i.journal_date ?? "").includes(q)
      )
      .sort((a, b) => (b.journal_date || b.updated_at).localeCompare(a.journal_date || a.updated_at));
  }, [items, search]);

  const newNote = async () => {
    await flushNow();
    const nowIso = new Date().toISOString();
    const saved = await saveItem({
      uid: `vjournal-${crypto.randomUUID()}@valdav.local`,
      calendar_id: resolveTargetCalendarId("VJOURNAL"),
      kind: "VJOURNAL",
      summary: "Untitled note",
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
    });
    setReading(false);
    setSheetOpen(false);
    onSelectJournal(activeDateKey, saved.uid);
  };

  // The day's default journal can't be removed (every day has one), so it is
  // cleared instead; any other note is deleted.
  const removeCurrent = async () => {
    setConfirmOpen(false);
    if (journal._virtual) return;
    pending.current = null;
    if (timer.current) window.clearTimeout(timer.current);
    if (journal.is_daily_default) {
      const day = journal.journal_date || activeDateKey;
      setTitleDraft(formatHumanDate(day));
      setBodyDraft("");
      await saveItem({
        ...journal,
        summary: formatHumanDate(day),
        description: "",
        status: "DRAFT",
      });
      setSaveState("saved");
      return;
    }
    await deleteItem(journal.uid);
    onSelectJournal(activeDateKey, dailyJournalUid(activeDateKey));
  };

  const words = bodyDraft.trim() ? bodyDraft.trim().split(/\s+/).length : 0;
  const status =
    saveState === "saving" ? "Saving…" : saveState === "draft" ? "Not saved yet" : "Saved";
  const step = (d: number) => {
    const next = addDays(activeDateKey, d);
    void go(next, dailyJournalUid(next));
  };

  return (
    <div className="flex h-full flex-col bg-bg">
      {/* Top bar: journals · day switcher · view mode */}
      <header className="flex h-14 shrink-0 items-center justify-between px-2">
        <IconBtn label="All notes" onClick={() => setSheetOpen(true)}>
          <List className="h-6 w-6" />
        </IconBtn>

        <div className="flex items-center">
          <IconBtn label="Previous day" onClick={() => step(-1)}>
            <ChevronLeft className="h-6 w-6" />
          </IconBtn>
          <label className="relative flex h-11 min-w-28 items-center justify-center px-2 text-base font-semibold text-ink">
            {formatDayHeader(activeDateKey)}
            <input
              type="date"
              value={activeDateKey}
              onChange={(e) =>
                e.target.value && void go(e.target.value, dailyJournalUid(e.target.value))
              }
              aria-label="Pick date"
              className="absolute inset-0 h-full w-full opacity-0"
            />
          </label>
          <IconBtn label="Next day" onClick={() => step(1)}>
            <ChevronRight className="h-6 w-6" />
          </IconBtn>
        </div>

        <IconBtn
          label={reading ? "Edit" : "Read"}
          onClick={() => setReading((r) => !r)}
          active={reading}
        >
          {reading ? <PenLine className="h-6 w-6" /> : <Eye className="h-6 w-6" />}
        </IconBtn>
        <IconBtn label="More actions" onClick={() => setMenuOpen(true)}>
          <MoreVertical className="h-6 w-6" />
        </IconBtn>
      </header>

      <div className="px-5">
        <input
          value={titleDraft}
          onChange={(e) => {
            setTitleDraft(e.target.value);
            schedule(e.target.value, bodyDraft);
          }}
          placeholder={formatHumanDate(activeDateKey)}
          aria-label="Note title"
          className="w-full bg-transparent py-2 text-[26px] leading-8 font-bold tracking-tight text-ink placeholder:text-ink-faint/60 focus:outline-none"
        />
        <p className="pb-2 text-[13px] text-ink-faint">
          {journal.is_daily_default ? "Daily journal" : "Note"} · {words} words · {status}
        </p>
      </div>

      <div className="min-h-0 flex-1 overflow-hidden px-5">
        {reading ? (
          <div className="h-full overflow-y-auto pb-8">
            {bodyDraft.trim() ? (
              <MarkdownPreview markdown={bodyDraft} />
            ) : (
              <p className="text-base text-ink-faint">Nothing written yet.</p>
            )}
          </div>
        ) : (
          <LiveMarkdownEditor
            docKey={`${journal.uid}::${activeDateKey}`}
            value={bodyDraft}
            onChange={(next) => {
              setBodyDraft(next);
              schedule(titleDraft, next);
            }}
            placeholder="Write something…"
          />
        )}
      </div>

      <Sheet open={sheetOpen} onClose={() => setSheetOpen(false)} title="Notes">
        <SheetItem
          icon={<Plus className="h-5 w-5 text-journal" />}
          label="New note"
          hint={`For ${formatShortDate(activeDateKey)}`}
          onClick={newNote}
        />

        <div className="relative px-3 py-2">
          <Search className="pointer-events-none absolute top-1/2 left-7 h-5 w-5 -translate-y-1/2 text-ink-faint" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search notes"
            className="h-12 w-full rounded-2xl border border-border bg-bg pr-4 pl-11 text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none"
          />
        </div>

        {!search.trim() && dayJournals.length > 1 && (
          <>
            <p className="px-3 pt-2 pb-1 text-[13px] font-semibold tracking-wider text-ink-muted uppercase">
              This day
            </p>
            {dayJournals.map((j) => (
              <SheetItem
                key={j.uid}
                icon={<BookOpen className="h-5 w-5 text-journal" />}
                label={j.is_daily_default ? "Daily journal" : j.summary}
                hint={j.description.trim().split("\n")[0] || "Empty"}
                onClick={() => {
                  setSheetOpen(false);
                  void go(activeDateKey, j.uid);
                }}
              />
            ))}
          </>
        )}

        <p className="px-3 pt-3 pb-1 text-[13px] font-semibold tracking-wider text-ink-muted uppercase">
          {search.trim() ? "Results" : "Recent"}
        </p>
        {archive.length === 0 ? (
          <p className="px-3 py-4 text-[15px] text-ink-faint">No saved notes yet.</p>
        ) : (
          archive.slice(0, 60).map((j) => (
            <SheetItem
              key={j.uid}
              icon={<span className="text-xs font-semibold text-ink-muted">{(j.journal_date || "").slice(8)}</span>}
              label={j.summary}
              hint={`${formatShortDate(j.journal_date || activeDateKey)} · ${
                j.description.trim().split("\n")[0] || "Empty"
              }`}
              onClick={() => {
                setSheetOpen(false);
                void go(j.journal_date || activeDateKey, j.uid);
              }}
            />
          ))
        )}

      </Sheet>
      <Sheet open={menuOpen} onClose={() => setMenuOpen(false)} title="Note">
        <SheetItem
          icon={<Plus className="h-5 w-5 text-journal" />}
          label="New note"
          hint={`For ${formatShortDate(activeDateKey)}`}
          onClick={() => {
            setMenuOpen(false);
            void newNote();
          }}
        />
        {!journal._virtual && (
          <>
            <SheetItem
              icon={<FolderInput className="h-5 w-5 text-ink-muted" />}
              label="Move to calendar"
              hint="Choose where this note is stored and synced"
              onClick={() => {
                setMenuOpen(false);
                setMoveOpen(true);
              }}
            />
            <SheetItem
              danger
              icon={<Trash2 className="h-5 w-5" />}
              label={journal.is_daily_default ? "Clear this journal" : "Delete this note"}
              hint={journal.is_daily_default ? "Erase the text; the day keeps its journal" : "Remove it permanently"}
              onClick={() => {
                setMenuOpen(false);
                setConfirmOpen(true);
              }}
            />
          </>
        )}
        {journal._virtual && (
          <p className="px-3 py-3 text-sm text-ink-muted">
            This day's journal is saved as soon as you start writing; then you can move or clear it here.
          </p>
        )}
      </Sheet>

      <ConfirmDialog
        open={confirmOpen}
        title={journal.is_daily_default ? "Clear this journal?" : "Delete this note?"}
        message={
          journal.is_daily_default
            ? "The text will be erased. Every day always has a journal, so it stays available to write in again."
            : `"${journal.summary}" will be deleted. This cannot be undone.`
        }
        confirmLabel={journal.is_daily_default ? "Clear" : "Delete"}
        onCancel={() => setConfirmOpen(false)}
        onConfirm={removeCurrent}
      />
      <MoveDialog open={moveOpen} item={journal} onClose={() => setMoveOpen(false)} />
    </div>
  );
}
