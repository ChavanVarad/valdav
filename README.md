# Valdav

A local-first **Tauri v2** application for **Linux Desktop** and **Android**, built around RFC 5545 iCalendar components (`VEVENT`, `VTODO`, `VJOURNAL`).

## Views

0. **Agenda** — Today's `VEVENT`, `VTODO`, and `VJOURNAL` in one place, with a `+ Add` menu to create any component.
   - Supports **Google Calendar secret iCal (`.ics`) links** (and any `.ics` feed), displaying synced `VEVENT`s right in Agenda & Calendar.
   - Every `VEVENT` (local or Google Calendar) can be checkboxed. Checkbox states are stored per `(event_uid, occurrence_key)` in a dedicated SQLite `event_checks` overlay table so they survive `.ics` feed refreshes and work per-occurrence for recurring events.
   - In **Agenda** view, once the current time passes an event's end time, it automatically checks itself off (while still letting you manually uncheck it and preserving that override).
1. **Calendar** — Month and Week views showing `VEVENT`, `VTODO`, and `VJOURNAL` with a day inspector drawer.
2. **Tasks** — `VTODO`-only view with quick add, priority, due dates, progress, search, and filters (`Active`, `Today`, `Overdue`, `Upcoming`, `Completed`, `All`).
3. **Notes** — Distraction-free, Obsidian-style live-preview Markdown editor (CodeMirror 6) backed by `VJOURNAL`.
   - Every calendar day is presumed to have a default `VJOURNAL` entry (`daily-YYYY-MM-DD@valdav.local`), saved automatically to SQLite as soon as you type.
   - Switching to **Notes** fresh always opens today's default `VJOURNAL`.
   - You can also create additional `VJOURNAL` notes for any day while keeping the daily default journal focused.

## Nextcloud CalDAV

Open **Calendars** → *Nextcloud / CalDAV*, enter server URL, username and an App Password, discover calendars and connect. Two-way sync of VEVENT/VTODO/VJOURNAL (PUT/DELETE/REPORT with ETags). In `npm run dev` requests go through a Vite proxy (`/__dev_caldav_proxy`); in Tauri, Rust does them natively. Note: credentials are stored in plain text in the local DB/localStorage.

## Architecture

- **Frontend**: React 19 + TypeScript + Vite + Tailwind CSS v4 + CodeMirror 6 (`src/`).
- **Backend**: Rust + Tauri v2 + bundled SQLite (`rusqlite`) + `reqwest` with `rustls-tls` (`src-tauri/`).
- **Storage**: Local-first SQLite (`valdav.db` in the platform app data directory) with RFC 5545 `raw_ical`, `etag`, `href`, `sync_status`, `ctag`, and `sync_token` columns ready for full CalDAV two-way sync.
  - When running via `npm run dev` in a plain web browser (without Tauri), a `localStorage` fallback adapter automatically activates so you can preview the UI immediately.

## Development & Building

### 1. Web preview (no Rust required)
```bash
npm install
npm run dev
npm test
npm run build
```

### 2. Linux Desktop (Tauri v2)
Install Rust (`rustup`) and Tauri v2 Linux prerequisites (Debian/Ubuntu):
```bash
sudo apt update
sudo apt install -y libwebkit2gtk-4.1-dev build-essential curl wget file \
  libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev
```
Then run:
```bash
npm run tauri dev
# or build packages (.deb / .AppImage / .rpm):
npm run tauri build
```

### 3. Android (Tauri v2)
With Android Studio / SDK, NDK, `ANDROID_HOME`, `NDK_HOME`, and Rust Android targets installed:
```bash
rustup target add aarch64-linux-android armv7-linux-androideabi i686-linux-android x86_64-linux-android
npm run tauri android init
npm run tauri android dev
# or build APK / AAB:
npm run tauri android build
```
