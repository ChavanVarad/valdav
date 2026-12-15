import { useCallback, useEffect, useState } from "react";
import {
  BookOpen,
  Calendar as CalendarIcon,
  CalendarRange,
  CheckSquare,
  Globe,
  Moon,
  Sun,
} from "lucide-react";
import type { CalItem, ComponentKind, NavTab } from "./types";
import { dailyJournalUid, todayKey } from "./lib/dates";
import { ValdavProvider, useValdav } from "./store/useValdavStore";
import { AgendaView } from "./views/AgendaView";
import { CalendarView } from "./views/CalendarView";
import { TasksView } from "./views/TasksView";
import { NotesView } from "./views/NotesView";
import { ItemModal } from "./components/ItemModal";
import { CalendarsModal } from "./components/CalendarsModal";
import { useIsMobile, useKeyboardOpen } from "./mobile/hooks";
import { BottomNav, Sheet, SheetItem } from "./mobile/ui";
import { MobileAgenda } from "./mobile/MobileAgenda";
import { MobileCalendar } from "./mobile/MobileCalendar";
import { MobileTasks } from "./mobile/MobileTasks";
import { MobileNotes } from "./mobile/MobileNotes";

function AppShell() {
  const { loading, calendars, syncAllFeeds } = useValdav();
  const [activeTab, setActiveTab] = useState<NavTab>("agenda");
  const [focusMode, setFocusMode] = useState(false);

  // Notes target state
  const [notesDateKey, setNotesDateKey] = useState(() => todayKey());
  const [notesJournalUid, setNotesJournalUid] = useState<string | null>(() =>
    dailyJournalUid(todayKey())
  );

  // Modals
  const [itemModalOpen, setItemModalOpen] = useState(false);
  const [itemModalKind, setItemModalKind] = useState<ComponentKind>("VEVENT");
  const [itemModalDateKey, setItemModalDateKey] = useState<string>(() => todayKey());
  const [editingItem, setEditingItem] = useState<CalItem | null>(null);
  const [calendarsModalOpen, setCalendarsModalOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const isMobile = useIsMobile();
  const keyboardOpen = useKeyboardOpen();

  // Theme
  const [dark, setDark] = useState<boolean>(() => {
    const stored = localStorage.getItem("valdav:theme");
    if (stored === "dark") return true;
    if (stored === "light") return false;
    return window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? true;
  });

  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
    localStorage.setItem("valdav:theme", dark ? "dark" : "light");
  }, [dark]);

  // Auto-sync subscribed Google Calendar & Nextcloud CalDAV calendars once on initial load
  const [initialSynced, setInitialSynced] = useState(false);
  useEffect(() => {
    if (loading || initialSynced) return;
    setInitialSynced(true);
    if (
      calendars.some(
        (c) =>
          (c.source_type === "ics_feed" || c.source_type === "caldav") &&
          c.enabled
      )
    ) {
      syncAllFeeds().catch(() => {
        // Errors are captured on calendar.last_error
      });
    }
  }, [loading, initialSynced, calendars, syncAllFeeds]);

  // --- Tab history: every tab change is a history entry, so the mouse back
  // button (and Android's back gesture) returns to the previous tab. ---
  useEffect(() => {
    history.replaceState({ tab: "agenda" satisfies NavTab }, "");
    const onPop = (e: PopStateEvent) => {
      const tab = (e.state as { tab?: NavTab } | null)?.tab ?? "agenda";
      setFocusMode(false);
      setActiveTab(tab);
    };
    window.addEventListener("popstate", onPop);

    // Mouse side buttons: 3 = back, 4 = forward. Block default on every phase
    // so the engine can't also navigate (avoids double steps), act on mouseup.
    const isSide = (e: MouseEvent) => e.button === 3 || e.button === 4;
    const block = (e: MouseEvent) => {
      if (isSide(e)) e.preventDefault();
    };
    const onUp = (e: MouseEvent) => {
      if (!isSide(e)) return;
      e.preventDefault();
      if (e.button === 3) history.back();
      else history.forward();
    };
    window.addEventListener("mousedown", block);
    window.addEventListener("auxclick", block);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("popstate", onPop);
      window.removeEventListener("mousedown", block);
      window.removeEventListener("auxclick", block);
      window.removeEventListener("mouseup", onUp);
    };
  }, []);

  const navigateToTab = useCallback((tab: NavTab) => {
    const current = (history.state as { tab?: NavTab } | null)?.tab;
    if (current !== tab) history.pushState({ tab }, "");
    setActiveTab(tab);
  }, []);

  // Switching to Notes fresh ALWAYS opens today's default VJOURNAL!
  const handleSelectTab = useCallback((tab: NavTab) => {
    if (tab === "notes") {
      const t = todayKey();
      setNotesDateKey(t);
      setNotesJournalUid(dailyJournalUid(t));
    } else {
      setFocusMode(false);
    }
    navigateToTab(tab);
  }, [navigateToTab]);

  const handleOpenJournal = useCallback((journal: CalItem) => {
    const dk = journal.journal_date || journal.dtstart?.slice(0, 10) || todayKey();
    setNotesDateKey(dk);
    setNotesJournalUid(journal.uid);
    navigateToTab("notes");
  }, [navigateToTab]);

  const handleCreateItem = useCallback((kind: ComponentKind, dateKey: string) => {
    setEditingItem(null);
    setItemModalKind(kind);
    setItemModalDateKey(dateKey);
    setItemModalOpen(true);
  }, []);

  const handleEditItem = useCallback((item: CalItem) => {
    setEditingItem(item);
    setItemModalKind(item.kind);
    setItemModalDateKey(item.journal_date || item.dtstart?.slice(0, 10) || todayKey());
    setItemModalOpen(true);
  }, []);

  // Desktop keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isEditingText =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable ||
          target.closest(".cm-editor"));

      if (e.key === "Escape" && focusMode) {
        setFocusMode(false);
        return;
      }

      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === "f") {
        if (activeTab === "notes") {
          e.preventDefault();
          setFocusMode((f) => !f);
        }
        return;
      }

      if (isEditingText || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "1") handleSelectTab("agenda");
      else if (e.key === "2") handleSelectTab("calendar");
      else if (e.key === "3") handleSelectTab("tasks");
      else if (e.key === "4") handleSelectTab("notes");
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeTab, focusMode, handleSelectTab]);

  const navItems: Array<{
    id: NavTab;
    label: string;
    icon: typeof CalendarRange;
  }> = [
    { id: "agenda", label: "Agenda", icon: CalendarRange },
    { id: "calendar", label: "Calendar", icon: CalendarIcon },
    { id: "tasks", label: "Tasks", icon: CheckSquare },
    { id: "notes", label: "Notes", icon: BookOpen },
  ];

  const feedCount = calendars.filter(
    (c) => c.source_type === "ics_feed" || c.source_type === "caldav"
  ).length;

  if (isMobile) {
    const hideNav = keyboardOpen && activeTab === "notes";
    return (
      <div className="pt-safe flex h-full w-full flex-col overflow-hidden bg-bg text-ink">
        <main className="min-h-0 flex-1 overflow-hidden">
          {loading ? (
            <div className="flex h-full items-center justify-center text-base text-ink-faint">
              Loading…
            </div>
          ) : activeTab === "agenda" ? (
            <MobileAgenda
              onCreateItem={handleCreateItem}
              onEditItem={handleEditItem}
              onOpenJournal={handleOpenJournal}
              onOpenSettings={() => setSettingsOpen(true)}
            />
          ) : activeTab === "calendar" ? (
            <MobileCalendar
              onCreateItem={handleCreateItem}
              onEditItem={handleEditItem}
              onOpenJournal={handleOpenJournal}
            />
          ) : activeTab === "tasks" ? (
            <MobileTasks onEditItem={handleEditItem} />
          ) : (
            <MobileNotes
              activeDateKey={notesDateKey}
              activeJournalUid={notesJournalUid}
              onSelectJournal={(dk, uid) => {
                setNotesDateKey(dk);
                setNotesJournalUid(uid);
              }}
            />
          )}
        </main>
        {!hideNav && <BottomNav active={activeTab} onSelect={handleSelectTab} />}

        <Sheet open={settingsOpen} onClose={() => setSettingsOpen(false)} title="Settings">
          <SheetItem
            icon={<Globe className="h-5 w-5 text-accent" />}
            label="Calendars & sync"
            hint="Nextcloud, Google Calendar, import / export"
            onClick={() => {
              setSettingsOpen(false);
              setCalendarsModalOpen(true);
            }}
          />
          <SheetItem
            icon={dark ? <Sun className="h-5 w-5" /> : <Moon className="h-5 w-5" />}
            label={dark ? "Light mode" : "Dark mode"}
            onClick={() => setDark((d) => !d)}
          />
        </Sheet>

        <ItemModal
          open={itemModalOpen}
          initialKind={itemModalKind}
          initialDateKey={itemModalDateKey}
          editItem={editingItem}
          onClose={() => setItemModalOpen(false)}
          onOpenInNotes={handleOpenJournal}
        />
        <CalendarsModal
          open={calendarsModalOpen}
          onClose={() => setCalendarsModalOpen(false)}
        />
      </div>
    );
  }

  return (
    <div className="pt-safe flex h-full w-full overflow-hidden bg-bg text-ink">
      {/* Desktop Left Sidebar */}
      {!focusMode && (
        <aside className="hidden w-56 shrink-0 flex-col justify-between border-r border-border bg-surface px-3 py-5 md:flex">
          <div>
            {/* Brand */}
            <div className="mb-6 flex items-center gap-2.5 px-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-accent text-sm font-bold text-white shadow-sm">
                V
              </div>
              <div>
                <div className="text-sm font-bold tracking-tight text-ink">
                  Valdav
                </div>
                <div className="text-[10px] text-ink-faint">Local-first iCal</div>
              </div>
            </div>

            {/* Primary Navigation */}
            <nav className="space-y-1">
              {navItems.map(({ id, label, icon: Icon }) => {
                const active = activeTab === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => handleSelectTab(id)}
                    className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition ${
                      active
                        ? "bg-accent-soft text-accent"
                        : "text-ink-muted hover:bg-surface-hover hover:text-ink"
                    }`}
                  >
                    <Icon className="h-4 w-4" />
                    <span>{label}</span>
                  </button>
                );
              })}
            </nav>
          </div>

          {/* Utility footer */}
          <div className="space-y-1 border-t border-border pt-3">
            <button
              type="button"
              onClick={() => setCalendarsModalOpen(true)}
              className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-xs font-medium text-ink-muted hover:bg-surface-hover hover:text-ink"
            >
              <span className="flex items-center gap-2.5">
                <Globe className="h-4 w-4" />
                Calendars &amp; GCal
              </span>
              {feedCount > 0 && (
                <span className="rounded-full bg-surface-2 px-1.5 py-0.5 text-[10px] text-ink-faint">
                  {feedCount}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setDark((d) => !d)}
              className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-ink-muted hover:bg-surface-hover hover:text-ink"
            >
              {dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
              <span>{dark ? "Light Mode" : "Dark Mode"}</span>
            </button>
          </div>
        </aside>
      )}

      {/* Main View Container */}
      <main className="relative flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Mobile top compact utility bar (hidden in focusMode) */}
        {!focusMode && (
          <div className="flex items-center justify-between border-b border-border bg-surface/90 px-4 py-2.5 backdrop-blur-sm md:hidden">
            <div className="flex items-center gap-2">
              <div className="flex h-6 w-6 items-center justify-center rounded-lg bg-accent text-xs font-bold text-white">
                V
              </div>
              <span className="text-sm font-bold tracking-tight">Valdav</span>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setCalendarsModalOpen(true)}
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-ink-muted hover:bg-surface-hover"
                aria-label="Calendars and Google Calendar"
              >
                <Globe className="h-4 w-4" />
                <span>Calendars</span>
              </button>
              <button
                type="button"
                onClick={() => setDark((d) => !d)}
                className="rounded-lg p-1.5 text-ink-muted hover:bg-surface-hover"
                aria-label="Toggle theme"
              >
                {dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
              </button>
            </div>
          </div>
        )}

        <div className="min-h-0 flex-1 overflow-hidden">
          {loading ? (
            <div className="flex h-full items-center justify-center text-sm text-ink-faint">
              Loading your local store...
            </div>
          ) : activeTab === "agenda" ? (
            <AgendaView
              onCreateItem={handleCreateItem}
              onEditItem={handleEditItem}
              onOpenJournal={handleOpenJournal}
              onOpenCalendars={() => setCalendarsModalOpen(true)}
            />
          ) : activeTab === "calendar" ? (
            <CalendarView
              onCreateItem={handleCreateItem}
              onEditItem={handleEditItem}
              onOpenJournal={handleOpenJournal}
            />
          ) : activeTab === "tasks" ? (
            <TasksView onEditItem={handleEditItem} />
          ) : (
            <NotesView
              activeDateKey={notesDateKey}
              activeJournalUid={notesJournalUid}
              focusMode={focusMode}
              onToggleFocusMode={() => setFocusMode((f) => !f)}
              onSelectJournal={(dk, uid) => {
                setNotesDateKey(dk);
                setNotesJournalUid(uid);
              }}
            />
          )}
        </div>

        {/* Mobile Bottom Navigation Bar */}
        {!focusMode && (
          <nav className="pb-safe fixed inset-x-0 bottom-0 z-20 grid grid-cols-4 border-t border-border bg-surface/95 px-2 pt-1.5 backdrop-blur-md md:hidden">
            {navItems.map(({ id, label, icon: Icon }) => {
              const active = activeTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => handleSelectTab(id)}
                  className={`flex flex-col items-center justify-center gap-0.5 rounded-xl py-2 text-xs font-medium transition ${
                    active ? "text-accent" : "text-ink-muted"
                  }`}
                >
                  <Icon className={`h-6 w-6 ${active ? "stroke-[2.25]" : ""}`} />
                  <span>{label}</span>
                </button>
              );
            })}
          </nav>
        )}
      </main>

      {/* Modals */}
      <ItemModal
        open={itemModalOpen}
        initialKind={itemModalKind}
        initialDateKey={itemModalDateKey}
        editItem={editingItem}
        onClose={() => setItemModalOpen(false)}
        onOpenInNotes={handleOpenJournal}
      />
      <CalendarsModal
        open={calendarsModalOpen}
        onClose={() => setCalendarsModalOpen(false)}
      />
    </div>
  );
}

export default function App() {
  return (
    <ValdavProvider>
      <AppShell />
    </ValdavProvider>
  );
}
