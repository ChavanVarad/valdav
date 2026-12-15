import React, { useRef, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  Pencil,
  Save,
  Check,
  Cloud,
  Download,
  Eye,
  EyeOff,
  Globe,
  Link as LinkIcon,
  RefreshCw,
  Search,
  Star,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import type { Calendar, CaldavSyncResult, DiscoveredCaldavCalendar } from "../types";
import { DEFAULT_CALENDAR_ID } from "../lib/dates";
import { ConfirmDialog } from "./ConfirmDialog";
import { useValdav } from "../store/useValdavStore";
import { errorText } from "../lib/errors";

interface CalendarsModalProps {
  open: boolean;
  onClose: () => void;
}

type ModalTab = "nextcloud" | "gcal" | "ics";

const SWATCHES = [
  "#2563eb",
  "#4f46e5",
  "#059669",
  "#d97706",
  "#dc2626",
  "#9333ea",
  "#0891b2",
  "#db2777",
];

export function CalendarsModal({ open, onClose }: CalendarsModalProps) {
  const {
    calendars,
    defaultCalendarId,
    setDefaultCalendarId,
    syncingIds,
    addIcsFeedCalendar,
    discoverCaldav,
    addCaldavCalendar,
    syncCalendar,
    toggleCalendarEnabled,
    deleteCalendar,
    importIcsText,
    exportIcsText,
    renameCalendar,
    moveAllLocalItems,
    countMovableLocalItems,
    localHidden,
  } = useValdav();

  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [movePromptId, setMovePromptId] = useState<string | null>(null);
  const [movingAll, setMovingAll] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState<Calendar | null>(null);

  const [tab, setTab] = useState<ModalTab>("nextcloud");

  // Nextcloud / CalDAV state
  const [ncServerUrl, setNcServerUrl] = useState("");
  const [ncUsername, setNcUsername] = useState("");
  const [ncPassword, setNcPassword] = useState("");
  const [discovering, setDiscovering] = useState(false);
  const [discovered, setDiscovered] = useState<DiscoveredCaldavCalendar[]>([]);
  const [connectingUrl, setConnectingUrl] = useState<string | null>(null);

  // Google Calendar .ics feed state
  const [name, setName] = useState("Google Calendar");
  const [feedUrl, setFeedUrl] = useState("");
  const [color, setColor] = useState(SWATCHES[0]);
  const [addingFeed, setAddingFeed] = useState(false);

  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  if (!open) return null;

  const handleDiscoverNextcloud = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ncServerUrl.trim() || !ncUsername.trim() || !ncPassword) return;
    setDiscovering(true);
    setErrorMsg(null);
    setStatusMsg(null);
    setDiscovered([]);
    try {
      const found = await discoverCaldav(
        ncServerUrl.trim(),
        ncUsername.trim(),
        ncPassword
      );
      setDiscovered(found);
      if (found.length === 0) {
        setErrorMsg(
          "Connected, but no CalDAV calendars were found at that URL. Try your Nextcloud base URL (e.g. https://cloud.example.com) or full /remote.php/dav/calendars/<user>/ URL."
        );
      } else {
        setStatusMsg(
          `Found ${found.length} Nextcloud calendar${found.length === 1 ? "" : "s"}. Choose which ones to connect & sync.`
        );
      }
    } catch (err) {
      setErrorMsg(errorText(err, "CalDAV discovery failed."));
    } finally {
      setDiscovering(false);
    }
  };

  const syncSummary = (res: CaldavSyncResult): string => {
    let msg = `pulled ${res.pulled_count}, pushed ${res.pushed_count}, deleted ${res.deleted_count}`;
    if (res.skipped_count > 0) {
      msg += `. ⚠ ${res.skipped_count} item(s) were NOT uploaded because this calendar does not accept ${res.skipped_kinds.join(", ")}. Move them to another calendar.`;
    }
    return msg;
  };

  const handleSetDefault = (cal: Calendar) => {
    setDefaultCalendarId(cal.id);
    if (cal.id !== DEFAULT_CALENDAR_ID && !cal.read_only) setMovePromptId(cal.id);
  };

  const handleMoveAll = async (targetId: string) => {
    setMovingAll(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const { moved, failed } = await moveAllLocalItems(targetId);
      setMovePromptId(null);
      setStatusMsg(
        `Moved ${moved} item${moved === 1 ? "" : "s"} to the server calendar; they will upload shortly.` +
          (failed ? ` ${failed} could not be moved.` : "")
      );
    } catch (err) {
      setErrorMsg(errorText(err, "Could not move items."));
    } finally {
      setMovingAll(false);
    }
  };

  const startRename = (cal: Calendar) => {
    setRenamingId(cal.id);
    setRenameDraft(cal.name);
  };

  const submitRename = async () => {
    if (!renamingId) return;
    const id = renamingId;
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await renameCalendar(id, renameDraft);
      setRenamingId(null);
      if (res.remoteError) {
        setErrorMsg(
          `Renamed on this device, but the server did not accept the new name.\n${res.remoteError}`
        );
      } else {
        setStatusMsg(`Renamed to "${renameDraft.trim()}".`);
      }
    } catch (err) {
      setErrorMsg(errorText(err, "Could not rename the calendar."));
    }
  };

  const handleConnectDiscovered = async (item: DiscoveredCaldavCalendar) => {
    setConnectingUrl(item.url);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await addCaldavCalendar({
        name: item.name,
        url: item.url,
        color: item.color,
        username: ncUsername.trim(),
        password: ncPassword,
        components: item.components,
        ctag: item.ctag,
      });
      setStatusMsg(`Connected "${res.calendar.name}" — ${syncSummary(res)}.`);
      // First server calendar becomes the default, and offer to move local items there
      if (defaultCalendarId === DEFAULT_CALENDAR_ID) {
        setDefaultCalendarId(res.calendar.id);
        setMovePromptId(res.calendar.id);
      }
    } catch (err) {
      setErrorMsg(errorText(err, "CalDAV sync failed."));
    } finally {
      setConnectingUrl(null);
    }
  };

  const handleAddFeed = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!feedUrl.trim()) return;
    setAddingFeed(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await addIcsFeedCalendar({
        name: name.trim() || "Google Calendar",
        feedUrl: feedUrl.trim(),
        color,
      });
      setFeedUrl("");
      setStatusMsg(
        `Subscribed "${res.calendar.name}" — imported ${res.imported_count} items.`
      );
    } catch (err) {
      setErrorMsg(errorText(err, "Failed to sync feed."));
    } finally {
      setAddingFeed(false);
    }
  };

  const handleSyncOne = async (id: string) => {
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await syncCalendar(id);
      if (res.type === "caldav") {
        setStatusMsg(`Synced "${res.calendar.name}" — ${syncSummary(res)}.`);
      } else {
        setStatusMsg(
          `Synced "${res.calendar.name}" (${res.imported_count} items).`
        );
      }
    } catch (err) {
      setErrorMsg(errorText(err, "Sync failed."));
    }
  };

  const handleFileImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const text = await file.text();
      const count = await importIcsText(text, defaultCalendarId);
      setStatusMsg(`Imported ${count} items from ${file.name}.`);
    } catch (err) {
      setErrorMsg(
        errorText(err, "Failed to import .ics file.")
      );
    } finally {
      e.target.value = "";
    }
  };

  const handleExport = async () => {
    const ics = await exportIcsText();
    const blob = new Blob([ics], { type: "text/calendar;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `valdav-export-${new Date().toISOString().slice(0, 10)}.ics`;
    a.click();
    URL.revokeObjectURL(url);
    setStatusMsg("Exported all items as RFC 5545 .ics file.");
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-stretch justify-center bg-black/50 sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        className="flex h-[100dvh] w-full flex-col overflow-hidden pt-safe sm:h-auto sm:max-h-[90vh] sm:rounded-2xl border border-border bg-surface shadow-2xl sm:max-w-2xl sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-border px-5 py-3.5">
          <div>
            <h2 className="text-base font-semibold text-ink">
              Calendars, Nextcloud CalDAV &amp; Google Calendar
            </h2>
            <p className="text-xs text-ink-muted">
              Two-way Nextcloud CalDAV sync (VEVENT, VTODO, VJOURNAL) + Google Calendar .ics feeds
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-3 sm:p-1.5 text-ink-muted hover:bg-surface-hover hover:text-ink"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto p-5">
          {statusMsg && (
            <div className="flex items-start gap-2 rounded-lg border border-todo/30 bg-todo-soft px-3 py-2 text-xs text-todo">
              <Check className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{statusMsg}</span>
            </div>
          )}
          {errorMsg && (
            <div className="flex items-start gap-2 rounded-lg border border-danger/30 bg-danger-soft px-3 py-2 text-xs text-danger">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span className="min-w-0 break-words whitespace-pre-line select-text">{errorMsg}</span>
            </div>
          )}

          {movePromptId &&
            (() => {
              const target = calendars.find((c) => c.id === movePromptId);
              const n = target ? countMovableLocalItems(movePromptId) : 0;
              if (!target || n === 0) return null;
              return (
                <div className="rounded-xl border border-accent/40 bg-accent-soft px-4 py-3 text-sm text-ink">
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
                    <p>
                      You have <strong>{n}</strong> item{n === 1 ? "" : "s"} stored only on this device.
                      Move {n === 1 ? "it" : "them"} to <strong>{target.name}</strong> so{" "}
                      {n === 1 ? "it syncs" : "they sync"} with your server?
                    </p>
                  </div>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={movingAll}
                      onClick={() => handleMoveAll(target.id)}
                      className="rounded-lg bg-accent px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-60"
                    >
                      {movingAll ? "Moving…" : `Move ${n} item${n === 1 ? "" : "s"}`}
                    </button>
                    <button
                      type="button"
                      onClick={() => setMovePromptId(null)}
                      className="rounded-lg px-4 py-2.5 text-sm font-medium text-ink-muted hover:bg-surface-hover"
                    >
                      Keep on this device
                    </button>
                  </div>
                </div>
              );
            })()}

          {/* Connected Calendars */}
          <div>
            <div className="mb-2 flex items-center justify-between">
              <h3 className="text-xs font-semibold tracking-wider text-ink-faint uppercase">
                Your Calendars
              </h3>
              <span className="text-[11px] text-ink-faint">
                Star a writable calendar to make it default for new items
              </span>
            </div>
            <div className="space-y-2">
              {calendars
                .filter((c) => !(localHidden && c.id === DEFAULT_CALENDAR_ID))
                .map((cal) => {
                const isSyncing = Boolean(syncingIds[cal.id]);
                const isDefault = cal.id === defaultCalendarId;
                return (
                  <div
                    key={cal.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-bg/70 px-3.5 py-2.5"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <span
                        className="h-3 w-3 shrink-0 rounded-full"
                        style={{ backgroundColor: cal.color }}
                      />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {renamingId === cal.id ? (
                            <form
                              className="flex items-center gap-1"
                              onSubmit={(e) => {
                                e.preventDefault();
                                void submitRename();
                              }}
                            >
                              <input
                                autoFocus
                                value={renameDraft}
                                onChange={(e) => setRenameDraft(e.target.value)}
                                onKeyDown={(e) => e.key === "Escape" && setRenamingId(null)}
                                aria-label="Calendar name"
                                className="w-44 rounded-lg border border-accent bg-bg px-2.5 py-1.5 text-sm text-ink focus:outline-none"
                              />
                              <button
                                type="submit"
                                title="Save name"
                                className="rounded-lg p-2.5 text-accent hover:bg-accent-soft sm:p-1.5"
                              >
                                <Save className="h-4 w-4" />
                              </button>
                              <button
                                type="button"
                                title="Cancel"
                                onClick={() => setRenamingId(null)}
                                className="rounded-lg p-2.5 text-ink-muted hover:bg-surface-hover sm:p-1.5"
                              >
                                <X className="h-4 w-4" />
                              </button>
                            </form>
                          ) : (
                            <span className="truncate text-sm font-medium text-ink">
                              {cal.name}
                            </span>
                          )}
                          <span className="rounded bg-surface-2 px-1.5 py-0.5 text-[10px] font-medium text-ink-muted uppercase">
                            {cal.source_type === "caldav"
                              ? "CalDAV"
                              : cal.source_type === "ics_feed"
                                ? "iCal Feed"
                                : "Local"}
                          </span>
                          {isDefault && (
                            <span className="rounded bg-accent-soft px-1.5 py-0.5 text-[10px] font-semibold text-accent">
                              Default
                            </span>
                          )}
                        </div>
                        {cal.source_type !== "local" && (
                          <p
                            title={cal.last_error ?? undefined}
                            className={`line-clamp-2 text-[11px] ${
                              cal.last_error?.startsWith("Not uploaded")
                                ? "text-journal"
                                : "text-ink-faint"
                            }`}
                          >
                            {cal.last_error
                              ? cal.last_error.startsWith("Not uploaded")
                                ? `⚠ ${cal.last_error}`
                                : `Error: ${cal.last_error.split("\n")[0]}`
                              : cal.last_synced_at
                                ? `Last synced ${new Date(cal.last_synced_at).toLocaleString()}`
                                : "Not synced yet"}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1">
                      {!cal.read_only && (
                        <button
                          type="button"
                          onClick={() => handleSetDefault(cal)}
                          title={
                            isDefault
                              ? "Default calendar for new items"
                              : "Set as default calendar"
                          }
                          className={`rounded-lg p-3 sm:p-1.5 transition ${
                            isDefault
                              ? "text-journal"
                              : "text-ink-faint hover:bg-surface-hover hover:text-ink"
                          }`}
                        >
                          <Star
                            className={`h-3.5 w-3.5 ${isDefault ? "fill-current" : ""}`}
                          />
                        </button>
                      )}
                      {cal.source_type !== "ics_feed" && (
                        <button
                          type="button"
                          onClick={() => startRename(cal)}
                          title="Rename calendar"
                          className="rounded-lg p-3 sm:p-1.5 text-ink-muted hover:bg-surface-hover hover:text-ink"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                      )}
                      {cal.source_type !== "local" && (
                        <button
                          type="button"
                          onClick={() => handleSyncOne(cal.id)}
                          disabled={isSyncing}
                          title="Sync now"
                          className="rounded-lg p-3 sm:p-1.5 text-ink-muted hover:bg-surface-hover hover:text-ink disabled:opacity-50"
                        >
                          <RefreshCw
                            className={`h-3.5 w-3.5 ${isSyncing ? "animate-spin" : ""}`}
                          />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => toggleCalendarEnabled(cal.id)}
                        title={cal.enabled ? "Hide calendar" : "Show calendar"}
                        className="rounded-lg p-3 sm:p-1.5 text-ink-muted hover:bg-surface-hover hover:text-ink"
                      >
                        {cal.enabled ? (
                          <Eye className="h-3.5 w-3.5" />
                        ) : (
                          <EyeOff className="h-3.5 w-3.5 text-ink-faint" />
                        )}
                      </button>
                      {cal.source_type !== "local" && (
                        <button
                          type="button"
                          onClick={() => setConfirmRemove(cal)}
                          title="Remove calendar"
                          className="rounded-lg p-3 sm:p-1.5 text-ink-muted hover:bg-danger-soft hover:text-danger"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
              {localHidden && (
                <p className="px-1 text-[11px] text-ink-faint">
                  The on-device calendar is hidden while a server calendar is your default and it is empty.
                  It stays available as an offline fallback.
                </p>
              )}
            </div>
          </div>

          {/* Connection Tabs */}
          <div className="overflow-hidden rounded-xl border border-border bg-surface-2/40">
            <div className="grid grid-cols-3 border-b border-border bg-surface-2/80 p-1 text-xs font-medium">
              <button
                type="button"
                onClick={() => setTab("nextcloud")}
                className={`flex items-center justify-center gap-1.5 rounded-lg py-3 text-sm transition sm:py-2 sm:text-xs ${
                  tab === "nextcloud"
                    ? "bg-surface text-ink shadow-xs"
                    : "text-ink-muted hover:text-ink"
                }`}
              >
                <Cloud className="h-3.5 w-3.5 text-[#0082c9]" />
                Nextcloud / CalDAV
              </button>
              <button
                type="button"
                onClick={() => setTab("gcal")}
                className={`flex items-center justify-center gap-1.5 rounded-lg py-3 text-sm transition sm:py-2 sm:text-xs ${
                  tab === "gcal"
                    ? "bg-surface text-ink shadow-xs"
                    : "text-ink-muted hover:text-ink"
                }`}
              >
                <Globe className="h-3.5 w-3.5 text-event" />
                Google Calendar .ics
              </button>
              <button
                type="button"
                onClick={() => setTab("ics")}
                className={`flex items-center justify-center gap-1.5 rounded-lg py-3 text-sm transition sm:py-2 sm:text-xs ${
                  tab === "ics"
                    ? "bg-surface text-ink shadow-xs"
                    : "text-ink-muted hover:text-ink"
                }`}
              >
                <Upload className="h-3.5 w-3.5 text-todo" />
                Import / Export
              </button>
            </div>

            <div className="p-4">
              {/* Tab 1: Nextcloud / CalDAV */}
              {tab === "nextcloud" && (
                <div className="space-y-4">
                  <p className="text-xs leading-relaxed text-ink-muted">
                    Enter your Nextcloud server URL (e.g.{" "}
                    <code className="rounded bg-surface px-1 py-0.5 font-mono text-[11px]">
                      https://cloud.example.com
                    </code>
                    ) or direct CalDAV URL, your username, and a{" "}
                    <strong>Nextcloud App Password</strong> (<em>Settings → Security → Devices &amp; sessions</em>). Syncs{" "}
                    <code>VEVENT</code>, <code>VTODO</code>, and <code>VJOURNAL</code> two-way.
                  </p>

                  <form onSubmit={handleDiscoverNextcloud} className="space-y-3">
                    <div>
                      <label className="mb-1.5 block text-sm font-medium sm:text-xs text-ink-muted">
                        Nextcloud / CalDAV URL
                      </label>
                      <input
                        type="url"
                        required
                        value={ncServerUrl}
                        onChange={(e) => setNcServerUrl(e.target.value)}
                        placeholder="https://cloud.example.com"
                        className="w-full rounded-lg border border-border bg-bg px-3 py-2 font-mono text-xs text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none"
                      />
                    </div>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label className="mb-1.5 block text-sm font-medium sm:text-xs text-ink-muted">
                          Username
                        </label>
                        <input
                          type="text"
                          required
                          autoComplete="username"
                          value={ncUsername}
                          onChange={(e) => setNcUsername(e.target.value)}
                          placeholder="alice"
                          className="w-full rounded-lg border border-border bg-bg px-3.5 py-3 text-base sm:px-3 sm:py-2 sm:text-sm text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="mb-1.5 block text-sm font-medium sm:text-xs text-ink-muted">
                          App Password
                        </label>
                        <input
                          type="password"
                          required
                          autoComplete="current-password"
                          value={ncPassword}
                          onChange={(e) => setNcPassword(e.target.value)}
                          placeholder="xxxxx-xxxxx-xxxxx-xxxxx-xxxxx"
                          className="w-full rounded-lg border border-border bg-bg px-3.5 py-3 text-base sm:px-3 sm:py-2 sm:text-sm text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none"
                        />
                      </div>
                    </div>

                    <button
                      type="submit"
                      disabled={discovering}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#0082c9] px-5 py-3 text-base font-semibold sm:px-4 sm:py-2 sm:text-xs text-white shadow-sm hover:opacity-90 disabled:opacity-50"
                    >
                      <Search
                        className={`h-3.5 w-3.5 ${discovering ? "animate-pulse" : ""}`}
                      />
                      {discovering ? "Discovering Calendars..." : "Find Nextcloud Calendars"}
                    </button>
                  </form>

                  {discovered.length > 0 && (
                    <div className="space-y-2 border-t border-border pt-3">
                      <div className="text-[11px] font-semibold tracking-wider text-ink-faint uppercase">
                        Discovered Calendars ({discovered.length})
                      </div>
                      {discovered.map((d) => {
                        const already = calendars.some(
                          (c) => c.source_type === "caldav" && c.feed_url === d.url
                        );
                        const busy = connectingUrl === d.url;
                        return (
                          <div
                            key={d.url}
                            className="flex items-center justify-between gap-3 rounded-xl border border-border bg-surface px-3 py-2.5"
                          >
                            <div className="flex min-w-0 items-center gap-2.5">
                              <span
                                className="h-3 w-3 shrink-0 rounded-full"
                                style={{ backgroundColor: d.color }}
                              />
                              <div className="min-w-0">
                                <div className="truncate text-sm font-medium text-ink">
                                  {d.name}
                                </div>
                                <div className="flex flex-wrap gap-1 pt-0.5">
                                  {d.components.map((comp) => (
                                    <span
                                      key={comp}
                                      className="rounded bg-surface-2 px-1.5 py-0.5 text-[9px] font-semibold text-ink-muted"
                                    >
                                      {comp}
                                    </span>
                                  ))}
                                </div>
                              </div>
                            </div>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleConnectDiscovered(d)}
                              className={`shrink-0 rounded-lg px-3 py-1.5 text-xs font-semibold transition disabled:opacity-50 ${
                                already
                                  ? "border border-border bg-surface-2 text-ink hover:bg-surface-hover"
                                  : "bg-accent text-white hover:opacity-90"
                              }`}
                            >
                              {busy
                                ? "Syncing..."
                                : already
                                  ? "Re-sync"
                                  : "Connect & Sync"}
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* Tab 2: Google Calendar Secret .ics */}
              {tab === "gcal" && (
                <form onSubmit={handleAddFeed} className="space-y-3">
                  <p className="text-xs leading-relaxed text-ink-muted">
                    In Google Calendar: <strong>Settings → [Your Calendar] → Integrate calendar → Secret address in iCal format</strong>. Paste the{" "}
                    <code className="rounded bg-surface px-1 py-0.5 font-mono text-[11px]">
                      basic.ics
                    </code>{" "}
                    URL below. Synced events appear in Agenda &amp; Calendar and keep their local checkbox state across refreshes.
                  </p>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div className="sm:col-span-2">
                      <label className="mb-1.5 block text-sm font-medium sm:text-xs text-ink-muted">
                        Calendar Name
                      </label>
                      <input
                        type="text"
                        required
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        placeholder="Google Calendar"
                        className="w-full rounded-lg border border-border bg-bg px-3.5 py-3 text-base sm:px-3 sm:py-2 sm:text-sm text-ink focus:border-accent focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1.5 block text-sm font-medium sm:text-xs text-ink-muted">
                        Color
                      </label>
                      <div className="flex flex-wrap items-center gap-1.5 pt-1.5">
                        {SWATCHES.map((sw) => (
                          <button
                            key={sw}
                            type="button"
                            onClick={() => setColor(sw)}
                            className={`h-7 w-7 rounded-full transition ${
                              color === sw
                                ? "ring-2 ring-ink ring-offset-2 ring-offset-surface"
                                : ""
                            }`}
                            style={{ backgroundColor: sw }}
                            aria-label={`Color ${sw}`}
                          />
                        ))}
                      </div>
                    </div>
                  </div>

                  <div>
                    <label className="mb-1 flex items-center gap-1 text-xs font-medium text-ink-muted">
                      <LinkIcon className="h-3.5 w-3.5" /> Secret iCal (.ics) URL
                    </label>
                    <input
                      type="url"
                      required
                      value={feedUrl}
                      onChange={(e) => setFeedUrl(e.target.value)}
                      placeholder="https://calendar.google.com/calendar/ical/.../private-.../basic.ics"
                      className="w-full rounded-lg border border-border bg-bg px-3 py-2 font-mono text-xs text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={addingFeed || !feedUrl.trim()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-5 py-3 text-base font-semibold sm:px-4 sm:py-2 sm:text-xs text-white shadow-sm hover:opacity-90 disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${addingFeed ? "animate-spin" : ""}`}
                    />
                    {addingFeed ? "Fetching & Subscribing..." : "Add & Sync Feed"}
                  </button>
                </form>
              )}

              {/* Tab 3: Local .ics Import / Export */}
              {tab === "ics" && (
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold text-ink">
                      RFC 5545 iCalendar (.ics)
                    </h3>
                    <p className="text-xs text-ink-muted">
                      Import or back up VEVENT, VTODO, and VJOURNAL entries locally.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".ics,text/calendar"
                      onChange={handleFileImport}
                      className="hidden"
                    />
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface px-4 py-3 text-base font-medium sm:px-3 sm:py-2 sm:text-xs text-ink hover:bg-surface-hover"
                    >
                      <Upload className="h-3.5 w-3.5" />
                      Import .ics
                    </button>
                    <button
                      type="button"
                      onClick={handleExport}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface px-4 py-3 text-base font-medium sm:px-3 sm:py-2 sm:text-xs text-ink hover:bg-surface-hover"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Export .ics
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
      <ConfirmDialog
        open={confirmRemove !== null}
        title={`Remove "${confirmRemove?.name ?? ""}"?`}
        message={
          confirmRemove?.source_type === "caldav"
            ? "This removes the calendar from this app only; your server keeps its data. Any changes that have not been uploaded yet will be lost."
            : "The subscription and its cached events are removed from this app."
        }
        confirmLabel="Remove"
        onCancel={() => setConfirmRemove(null)}
        onConfirm={async () => {
          const c = confirmRemove;
          setConfirmRemove(null);
          if (c) await deleteCalendar(c.id);
        }}
      />
    </div>
  );
}
