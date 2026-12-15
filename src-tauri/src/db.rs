use chrono::Utc;
use rusqlite::{params, Connection, OptionalExtension};
use std::collections::HashSet;
use std::path::Path;

use crate::ical::serialize_component;
use crate::models::{CalItem, Calendar, EventCheck, DEFAULT_CALENDAR_ID};

pub struct Database {
    conn: Connection,
}

impl Database {
    pub fn open(path: &Path) -> Result<Self, String> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let conn = Connection::open(path).map_err(|e| e.to_string())?;
        conn.execute_batch("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;")
            .map_err(|e| e.to_string())?;
        let db = Self { conn };
        db.migrate()?;
        Ok(db)
    }

    fn migrate(&self) -> Result<(), String> {
        self.conn
            .execute_batch(
                "
                CREATE TABLE IF NOT EXISTS calendars (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    color TEXT NOT NULL,
                    source_type TEXT NOT NULL DEFAULT 'local',
                    feed_url TEXT,
                    caldav_username TEXT,
                    caldav_password TEXT,
                    supported_components_json TEXT NOT NULL DEFAULT '[\"VEVENT\",\"VTODO\",\"VJOURNAL\"]',
                    read_only INTEGER NOT NULL DEFAULT 0,
                    enabled INTEGER NOT NULL DEFAULT 1,
                    ctag TEXT,
                    sync_token TEXT,
                    last_synced_at TEXT,
                    last_error TEXT,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS items (
                    uid TEXT PRIMARY KEY,
                    calendar_id TEXT NOT NULL,
                    kind TEXT NOT NULL,
                    summary TEXT NOT NULL DEFAULT '',
                    description TEXT NOT NULL DEFAULT '',
                    location TEXT,
                    dtstart TEXT,
                    dtend TEXT,
                    due TEXT,
                    all_day INTEGER NOT NULL DEFAULT 0,
                    status TEXT,
                    priority INTEGER NOT NULL DEFAULT 0,
                    percent_complete INTEGER NOT NULL DEFAULT 0,
                    completed_at TEXT,
                    categories_json TEXT NOT NULL DEFAULT '[]',
                    rrule TEXT,
                    is_daily_default INTEGER NOT NULL DEFAULT 0,
                    journal_date TEXT,
                    raw_ical TEXT,
                    etag TEXT,
                    href TEXT,
                    sync_status TEXT NOT NULL DEFAULT 'local',
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL,
                    FOREIGN KEY (calendar_id) REFERENCES calendars(id) ON DELETE CASCADE
                );

                CREATE INDEX IF NOT EXISTS idx_items_kind ON items(kind);
                CREATE INDEX IF NOT EXISTS idx_items_calendar ON items(calendar_id);
                CREATE INDEX IF NOT EXISTS idx_items_journal_date ON items(journal_date);

                -- Local overlay table for VEVENT checkboxes (survives Google Calendar & CalDAV re-syncs!)
                CREATE TABLE IF NOT EXISTS event_checks (
                    event_uid TEXT NOT NULL,
                    occurrence_key TEXT NOT NULL,
                    state TEXT NOT NULL,
                    updated_at TEXT NOT NULL,
                    PRIMARY KEY (event_uid, occurrence_key)
                );
                ",
            )
            .map_err(|e| e.to_string())?;

        // Idempotent column migrations for existing DBs
        let _ = self
            .conn
            .execute("ALTER TABLE calendars ADD COLUMN caldav_username TEXT", []);
        let _ = self
            .conn
            .execute("ALTER TABLE calendars ADD COLUMN caldav_password TEXT", []);
        let _ = self.conn.execute(
            "ALTER TABLE calendars ADD COLUMN supported_components_json TEXT NOT NULL DEFAULT '[\"VEVENT\",\"VTODO\",\"VJOURNAL\"]'",
            [],
        );

        let now = Utc::now().to_rfc3339();
        self.conn
            .execute(
                "INSERT OR IGNORE INTO calendars
                 (id, name, color, source_type, feed_url, read_only, enabled, created_at, updated_at)
                 VALUES (?1, 'Personal', '#4f46e5', 'local', NULL, 0, 1, ?2, ?2)",
                params![DEFAULT_CALENDAR_ID, now],
            )
            .map_err(|e| e.to_string())?;

        Ok(())
    }

    fn map_calendar_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<Calendar> {
        let comp_json: String = row.get(7)?;
        let supported_components: Vec<String> = serde_json::from_str(&comp_json).unwrap_or_else(|_| {
            vec![
                "VEVENT".to_string(),
                "VTODO".to_string(),
                "VJOURNAL".to_string(),
            ]
        });
        Ok(Calendar {
            id: row.get(0)?,
            name: row.get(1)?,
            color: row.get(2)?,
            source_type: row.get(3)?,
            feed_url: row.get(4)?,
            caldav_username: row.get(5)?,
            caldav_password: row.get(6)?,
            supported_components,
            read_only: row.get::<_, i32>(8)? != 0,
            enabled: row.get::<_, i32>(9)? != 0,
            ctag: row.get(10)?,
            sync_token: row.get(11)?,
            last_synced_at: row.get(12)?,
            last_error: row.get(13)?,
            created_at: row.get(14)?,
            updated_at: row.get(15)?,
        })
    }

    pub fn list_calendars(&self) -> Result<Vec<Calendar>, String> {
        let mut stmt = self
            .conn
            .prepare(
                "SELECT id, name, color, source_type, feed_url,
                        caldav_username, caldav_password, supported_components_json,
                        read_only, enabled, ctag, sync_token, last_synced_at,
                        last_error, created_at, updated_at
                 FROM calendars
                 ORDER BY CASE WHEN id = ?1 THEN 0 ELSE 1 END, created_at ASC",
            )
            .map_err(|e| e.to_string())?;

        let rows = stmt
            .query_map(params![DEFAULT_CALENDAR_ID], Self::map_calendar_row)
            .map_err(|e| e.to_string())?;

        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())
    }

    pub fn get_calendar(&self, id: &str) -> Result<Option<Calendar>, String> {
        let mut stmt = self
            .conn
            .prepare(
                "SELECT id, name, color, source_type, feed_url,
                        caldav_username, caldav_password, supported_components_json,
                        read_only, enabled, ctag, sync_token, last_synced_at,
                        last_error, created_at, updated_at
                 FROM calendars WHERE id = ?1",
            )
            .map_err(|e| e.to_string())?;

        stmt.query_row(params![id], Self::map_calendar_row)
            .optional()
            .map_err(|e| e.to_string())
    }

    pub fn upsert_calendar(&self, mut cal: Calendar) -> Result<Calendar, String> {
        let now = Utc::now().to_rfc3339();
        if cal.created_at.is_empty() {
            cal.created_at = now.clone();
        }
        cal.updated_at = now;
        let comp_json = serde_json::to_string(&cal.supported_components)
            .unwrap_or_else(|_| "[\"VEVENT\",\"VTODO\",\"VJOURNAL\"]".into());

        self.conn
            .execute(
                "INSERT INTO calendars
                 (id, name, color, source_type, feed_url, caldav_username, caldav_password,
                  supported_components_json, read_only, enabled, ctag, sync_token,
                  last_synced_at, last_error, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16)
                 ON CONFLICT(id) DO UPDATE SET
                    name = excluded.name,
                    color = excluded.color,
                    source_type = excluded.source_type,
                    feed_url = excluded.feed_url,
                    caldav_username = excluded.caldav_username,
                    caldav_password = excluded.caldav_password,
                    supported_components_json = excluded.supported_components_json,
                    read_only = excluded.read_only,
                    enabled = excluded.enabled,
                    ctag = excluded.ctag,
                    sync_token = excluded.sync_token,
                    last_synced_at = excluded.last_synced_at,
                    last_error = excluded.last_error,
                    updated_at = excluded.updated_at",
                params![
                    cal.id,
                    cal.name,
                    cal.color,
                    cal.source_type,
                    cal.feed_url,
                    cal.caldav_username,
                    cal.caldav_password,
                    comp_json,
                    if cal.read_only { 1 } else { 0 },
                    if cal.enabled { 1 } else { 0 },
                    cal.ctag,
                    cal.sync_token,
                    cal.last_synced_at,
                    cal.last_error,
                    cal.created_at,
                    cal.updated_at,
                ],
            )
            .map_err(|e| e.to_string())?;

        Ok(cal)
    }

    pub fn delete_calendar(&self, calendar_id: &str) -> Result<(), String> {
        if calendar_id == DEFAULT_CALENDAR_ID {
            return Ok(());
        }
        self.conn
            .execute("DELETE FROM calendars WHERE id = ?1", params![calendar_id])
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    fn map_item_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<CalItem> {
        let cats_json: String = row.get(14)?;
        let categories: Vec<String> = serde_json::from_str(&cats_json).unwrap_or_default();
        Ok(CalItem {
            uid: row.get(0)?,
            calendar_id: row.get(1)?,
            kind: row.get(2)?,
            summary: row.get(3)?,
            description: row.get(4)?,
            location: row.get(5)?,
            dtstart: row.get(6)?,
            dtend: row.get(7)?,
            due: row.get(8)?,
            all_day: row.get::<_, i32>(9)? != 0,
            status: row.get(10)?,
            priority: row.get(11)?,
            percent_complete: row.get(12)?,
            completed_at: row.get(13)?,
            categories,
            rrule: row.get(15)?,
            is_daily_default: row.get::<_, i32>(16)? != 0,
            journal_date: row.get(17)?,
            raw_ical: row.get(18)?,
            etag: row.get(19)?,
            href: row.get(20)?,
            sync_status: row.get(21)?,
            created_at: row.get(22)?,
            updated_at: row.get(23)?,
        })
    }

    pub fn list_items(&self, calendar_id: Option<&str>) -> Result<Vec<CalItem>, String> {
        let sql = if calendar_id.is_some() {
            "SELECT uid, calendar_id, kind, summary, description, location,
                    dtstart, dtend, due, all_day, status, priority, percent_complete,
                    completed_at, categories_json, rrule, is_daily_default, journal_date,
                    raw_ical, etag, href, sync_status, created_at, updated_at
             FROM items
             WHERE sync_status != 'deleted' AND calendar_id = ?1
             ORDER BY updated_at DESC"
        } else {
            "SELECT uid, calendar_id, kind, summary, description, location,
                    dtstart, dtend, due, all_day, status, priority, percent_complete,
                    completed_at, categories_json, rrule, is_daily_default, journal_date,
                    raw_ical, etag, href, sync_status, created_at, updated_at
             FROM items
             WHERE sync_status != 'deleted'
             ORDER BY updated_at DESC"
        };

        let mut stmt = self.conn.prepare(sql).map_err(|e| e.to_string())?;
        let items = if let Some(cid) = calendar_id {
            stmt.query_map(params![cid], Self::map_item_row)
                .map_err(|e| e.to_string())?
                .collect::<Result<Vec<_>, _>>()
                .map_err(|e| e.to_string())?
        } else {
            stmt.query_map([], Self::map_item_row)
                .map_err(|e| e.to_string())?
                .collect::<Result<Vec<_>, _>>()
                .map_err(|e| e.to_string())?
        };
        Ok(items)
    }

    /// Includes `sync_status = 'deleted'` tombstones so CalDAV sync can push DELETEs.
    pub fn list_all_items_for_calendar(&self, calendar_id: &str) -> Result<Vec<CalItem>, String> {
        let mut stmt = self
            .conn
            .prepare(
                "SELECT uid, calendar_id, kind, summary, description, location,
                        dtstart, dtend, due, all_day, status, priority, percent_complete,
                        completed_at, categories_json, rrule, is_daily_default, journal_date,
                        raw_ical, etag, href, sync_status, created_at, updated_at
                 FROM items
                 WHERE calendar_id = ?1",
            )
            .map_err(|e| e.to_string())?;

        let rows = stmt
            .query_map(params![calendar_id], Self::map_item_row)
            .map_err(|e| e.to_string())?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())
    }

    pub fn upsert_item(&self, mut item: CalItem) -> Result<CalItem, String> {
        let now = Utc::now().to_rfc3339();
        if item.created_at.is_empty() {
            item.created_at = now.clone();
        }
        item.updated_at = now;
        if item.sync_status == "synced" {
            item.sync_status = "dirty".to_string();
        } else if item.sync_status.is_empty() {
            item.sync_status = "local".to_string();
        }

        let raw = format!(
            "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Valdav//EN\r\n{}\r\nEND:VCALENDAR",
            serialize_component(&item)
        );
        item.raw_ical = Some(raw);

        let cats_json = serde_json::to_string(&item.categories).unwrap_or_else(|_| "[]".into());

        self.conn
            .execute(
                "INSERT INTO items
                 (uid, calendar_id, kind, summary, description, location,
                  dtstart, dtend, due, all_day, status, priority, percent_complete,
                  completed_at, categories_json, rrule, is_daily_default, journal_date,
                  raw_ical, etag, href, sync_status, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13,
                         ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?23, ?24)
                 ON CONFLICT(uid) DO UPDATE SET
                    calendar_id = excluded.calendar_id,
                    kind = excluded.kind,
                    summary = excluded.summary,
                    description = excluded.description,
                    location = excluded.location,
                    dtstart = excluded.dtstart,
                    dtend = excluded.dtend,
                    due = excluded.due,
                    all_day = excluded.all_day,
                    status = excluded.status,
                    priority = excluded.priority,
                    percent_complete = excluded.percent_complete,
                    completed_at = excluded.completed_at,
                    categories_json = excluded.categories_json,
                    rrule = excluded.rrule,
                    is_daily_default = excluded.is_daily_default,
                    journal_date = excluded.journal_date,
                    raw_ical = excluded.raw_ical,
                    etag = excluded.etag,
                    href = excluded.href,
                    sync_status = excluded.sync_status,
                    updated_at = excluded.updated_at",
                params![
                    item.uid,
                    item.calendar_id,
                    item.kind,
                    item.summary,
                    item.description,
                    item.location,
                    item.dtstart,
                    item.dtend,
                    item.due,
                    if item.all_day { 1 } else { 0 },
                    item.status,
                    item.priority,
                    item.percent_complete,
                    item.completed_at,
                    cats_json,
                    item.rrule,
                    if item.is_daily_default { 1 } else { 0 },
                    item.journal_date,
                    item.raw_ical,
                    item.etag,
                    item.href,
                    item.sync_status,
                    item.created_at,
                    item.updated_at,
                ],
            )
            .map_err(|e| e.to_string())?;

        Ok(item)
    }

    pub fn apply_caldav_sync(
        &mut self,
        calendar_id: &str,
        synced_items: Vec<CalItem>,
        removed_uids: Vec<String>,
    ) -> Result<(), String> {
        let tx = self.conn.transaction().map_err(|e| e.to_string())?;
        for uid in removed_uids {
            tx.execute(
                "DELETE FROM items WHERE uid = ?1 AND calendar_id = ?2",
                params![uid, calendar_id],
            )
            .map_err(|e| e.to_string())?;
        }
        for item in synced_items {
            let cats_json =
                serde_json::to_string(&item.categories).unwrap_or_else(|_| "[]".into());
            tx.execute(
                "INSERT INTO items
                 (uid, calendar_id, kind, summary, description, location,
                  dtstart, dtend, due, all_day, status, priority, percent_complete,
                  completed_at, categories_json, rrule, is_daily_default, journal_date,
                  raw_ical, etag, href, sync_status, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13,
                         ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, 'synced', ?22, ?23)
                 ON CONFLICT(uid) DO UPDATE SET
                    calendar_id = excluded.calendar_id,
                    kind = excluded.kind,
                    summary = excluded.summary,
                    description = excluded.description,
                    location = excluded.location,
                    dtstart = excluded.dtstart,
                    dtend = excluded.dtend,
                    due = excluded.due,
                    all_day = excluded.all_day,
                    status = excluded.status,
                    priority = excluded.priority,
                    percent_complete = excluded.percent_complete,
                    completed_at = excluded.completed_at,
                    categories_json = excluded.categories_json,
                    rrule = excluded.rrule,
                    is_daily_default = excluded.is_daily_default,
                    journal_date = excluded.journal_date,
                    raw_ical = excluded.raw_ical,
                    etag = excluded.etag,
                    href = excluded.href,
                    sync_status = 'synced',
                    updated_at = excluded.updated_at",
                params![
                    item.uid,
                    calendar_id,
                    item.kind,
                    item.summary,
                    item.description,
                    item.location,
                    item.dtstart,
                    item.dtend,
                    item.due,
                    if item.all_day { 1 } else { 0 },
                    item.status,
                    item.priority,
                    item.percent_complete,
                    item.completed_at,
                    cats_json,
                    item.rrule,
                    if item.is_daily_default { 1 } else { 0 },
                    item.journal_date,
                    item.raw_ical,
                    item.etag,
                    item.href,
                    item.created_at,
                    item.updated_at,
                ],
            )
            .map_err(|e| e.to_string())?;
        }
        tx.commit().map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn replace_feed_items(
        &mut self,
        calendar_id: &str,
        incoming: Vec<CalItem>,
    ) -> Result<(usize, usize), String> {
        let tx = self.conn.transaction().map_err(|e| e.to_string())?;

        let existing_uids: Vec<String> = {
            let mut stmt = tx
                .prepare("SELECT uid FROM items WHERE calendar_id = ?1")
                .map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map(params![calendar_id], |r| r.get::<_, String>(0))
                .map_err(|e| e.to_string())?;
            rows.collect::<Result<Vec<_>, _>>()
                .map_err(|e| e.to_string())?
        };

        let incoming_uids: HashSet<String> = incoming.iter().map(|i| i.uid.clone()).collect();
        let mut removed_count = 0usize;
        for uid in existing_uids {
            if !incoming_uids.contains(&uid) {
                tx.execute(
                    "DELETE FROM items WHERE uid = ?1 AND calendar_id = ?2",
                    params![uid, calendar_id],
                )
                .map_err(|e| e.to_string())?;
                removed_count += 1;
            }
        }

        let imported_count = incoming.len();
        for mut item in incoming {
            item.calendar_id = calendar_id.to_string();
            item.sync_status = "synced".to_string();
            let cats_json =
                serde_json::to_string(&item.categories).unwrap_or_else(|_| "[]".into());
            tx.execute(
                "INSERT INTO items
                 (uid, calendar_id, kind, summary, description, location,
                  dtstart, dtend, due, all_day, status, priority, percent_complete,
                  completed_at, categories_json, rrule, is_daily_default, journal_date,
                  raw_ical, etag, href, sync_status, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13,
                         ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?23, ?24)
                 ON CONFLICT(uid) DO UPDATE SET
                    calendar_id = excluded.calendar_id,
                    kind = excluded.kind,
                    summary = excluded.summary,
                    description = excluded.description,
                    location = excluded.location,
                    dtstart = excluded.dtstart,
                    dtend = excluded.dtend,
                    due = excluded.due,
                    all_day = excluded.all_day,
                    status = excluded.status,
                    priority = excluded.priority,
                    percent_complete = excluded.percent_complete,
                    completed_at = excluded.completed_at,
                    categories_json = excluded.categories_json,
                    rrule = excluded.rrule,
                    is_daily_default = excluded.is_daily_default,
                    journal_date = excluded.journal_date,
                    raw_ical = excluded.raw_ical,
                    sync_status = 'synced',
                    updated_at = excluded.updated_at",
                params![
                    item.uid,
                    item.calendar_id,
                    item.kind,
                    item.summary,
                    item.description,
                    item.location,
                    item.dtstart,
                    item.dtend,
                    item.due,
                    if item.all_day { 1 } else { 0 },
                    item.status,
                    item.priority,
                    item.percent_complete,
                    item.completed_at,
                    cats_json,
                    item.rrule,
                    if item.is_daily_default { 1 } else { 0 },
                    item.journal_date,
                    item.raw_ical,
                    item.etag,
                    item.href,
                    item.sync_status,
                    item.created_at,
                    item.updated_at,
                ],
            )
            .map_err(|e| e.to_string())?;
        }

        // Note: `event_checks` is untouched during feed refresh so local checkboxes survive!
        tx.commit().map_err(|e| e.to_string())?;
        Ok((imported_count, removed_count))
    }

    pub fn delete_item(&self, uid: &str) -> Result<(), String> {
        let row: Option<(String, Option<String>)> = self
            .conn
            .query_row(
                "SELECT sync_status, href FROM items WHERE uid = ?1",
                params![uid],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()
            .map_err(|e| e.to_string())?;

        if let Some((status, href)) = row {
            if href.is_some() && matches!(status.as_str(), "synced" | "dirty") {
                let now = Utc::now().to_rfc3339();
                self.conn
                    .execute(
                        "UPDATE items SET sync_status = 'deleted', updated_at = ?2 WHERE uid = ?1",
                        params![uid, now],
                    )
                    .map_err(|e| e.to_string())?;
                return Ok(());
            }
        }
        self.conn
            .execute("DELETE FROM items WHERE uid = ?1", params![uid])
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn list_event_checks(&self) -> Result<Vec<EventCheck>, String> {
        let mut stmt = self
            .conn
            .prepare("SELECT event_uid, occurrence_key, state, updated_at FROM event_checks")
            .map_err(|e| e.to_string())?;

        let rows = stmt
            .query_map([], |row| {
                Ok(EventCheck {
                    event_uid: row.get(0)?,
                    occurrence_key: row.get(1)?,
                    state: row.get(2)?,
                    updated_at: row.get(3)?,
                })
            })
            .map_err(|e| e.to_string())?;

        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())
    }

    pub fn set_event_check(
        &self,
        event_uid: &str,
        occurrence_key: &str,
        state: &str,
    ) -> Result<EventCheck, String> {
        let now = Utc::now().to_rfc3339();
        self.conn
            .execute(
                "INSERT INTO event_checks (event_uid, occurrence_key, state, updated_at)
                 VALUES (?1, ?2, ?3, ?4)
                 ON CONFLICT(event_uid, occurrence_key) DO UPDATE SET
                    state = excluded.state,
                    updated_at = excluded.updated_at",
                params![event_uid, occurrence_key, state, now],
            )
            .map_err(|e| e.to_string())?;

        Ok(EventCheck {
            event_uid: event_uid.to_string(),
            occurrence_key: occurrence_key.to_string(),
            state: state.to_string(),
            updated_at: now,
        })
    }

    pub fn clear_event_check(&self, event_uid: &str, occurrence_key: &str) -> Result<(), String> {
        self.conn
            .execute(
                "DELETE FROM event_checks WHERE event_uid = ?1 AND occurrence_key = ?2",
                params![event_uid, occurrence_key],
            )
            .map_err(|e| e.to_string())?;
        Ok(())
    }
}
