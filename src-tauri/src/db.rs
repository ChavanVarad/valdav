use chrono::Utc;
use rusqlite::{params, Connection, OptionalExtension};
use std::collections::{HashMap, HashSet};
use std::path::Path;

use crate::ical::serialize_component;
use crate::models::{CalItem, Calendar, EventCheck, DEFAULT_CALENDAR_ID};

const ITEMS_DDL: &str = "
CREATE TABLE IF NOT EXISTS items (
    uid TEXT NOT NULL,
    recurrence_id TEXT NOT NULL DEFAULT '',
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
    exdates_json TEXT NOT NULL DEFAULT '[]',
    is_daily_default INTEGER NOT NULL DEFAULT 0,
    journal_date TEXT,
    raw_ical TEXT,
    etag TEXT,
    href TEXT,
    sync_status TEXT NOT NULL DEFAULT 'local',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (uid, recurrence_id),
    FOREIGN KEY (calendar_id) REFERENCES calendars(id) ON DELETE CASCADE
);";

const ITEM_COLS: &str = "uid, recurrence_id, calendar_id, kind, summary, description, location,
    dtstart, dtend, due, all_day, status, priority, percent_complete, completed_at,
    categories_json, rrule, exdates_json, is_daily_default, journal_date, raw_ical,
    etag, href, sync_status, created_at, updated_at";

const UPSERT_ITEM_SQL: &str = "INSERT INTO items
    (uid, recurrence_id, calendar_id, kind, summary, description, location,
     dtstart, dtend, due, all_day, status, priority, percent_complete, completed_at,
     categories_json, rrule, exdates_json, is_daily_default, journal_date, raw_ical,
     etag, href, sync_status, created_at, updated_at)
    VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17,
            ?18, ?19, ?20, ?21, ?22, ?23, ?24, ?25, ?26)
    ON CONFLICT(uid, recurrence_id) DO UPDATE SET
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
        exdates_json = excluded.exdates_json,
        is_daily_default = excluded.is_daily_default,
        journal_date = excluded.journal_date,
        raw_ical = excluded.raw_ical,
        etag = excluded.etag,
        href = excluded.href,
        sync_status = excluded.sync_status,
        updated_at = excluded.updated_at";

fn write_item(conn: &Connection, item: &CalItem) -> Result<(), String> {
    let cats_json = serde_json::to_string(&item.categories).unwrap_or_else(|_| "[]".into());
    let ex_json = serde_json::to_string(&item.exdates).unwrap_or_else(|_| "[]".into());
    conn.execute(
        UPSERT_ITEM_SQL,
        params![
            item.uid,
            item.recurrence_id.clone().unwrap_or_default(),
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
            ex_json,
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
    Ok(())
}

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

                -- Server resources to DELETE on next sync (items moved to another calendar)
                CREATE TABLE IF NOT EXISTS pending_remote_deletes (
                    calendar_id TEXT NOT NULL,
                    href TEXT NOT NULL,
                    etag TEXT,
                    PRIMARY KEY (calendar_id, href)
                );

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

        self.migrate_items()?;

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

    fn migrate_items(&self) -> Result<(), String> {
        let columns: Vec<String> = {
            let mut stmt = self
                .conn
                .prepare("PRAGMA table_info(items)")
                .map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map([], |r| r.get::<_, String>(1))
                .map_err(|e| e.to_string())?;
            rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())?
        };
        let exists = !columns.is_empty();
        let upgraded = columns.iter().any(|c| c == "recurrence_id");

        if exists && !upgraded {
            // v1 -> v2: primary key becomes (uid, recurrence_id) so that
            // RECURRENCE-ID overrides can live next to their master event.
            self.conn
                .execute_batch("ALTER TABLE items RENAME TO items_old;")
                .map_err(|e| e.to_string())?;
            self.conn
                .execute_batch(ITEMS_DDL)
                .map_err(|e| e.to_string())?;
            self.conn
                .execute_batch(
                    "INSERT INTO items
                       (uid, recurrence_id, calendar_id, kind, summary, description, location,
                        dtstart, dtend, due, all_day, status, priority, percent_complete,
                        completed_at, categories_json, rrule, exdates_json, is_daily_default,
                        journal_date, raw_ical, etag, href, sync_status, created_at, updated_at)
                     SELECT uid, '', calendar_id, kind, summary, description, location,
                        dtstart, dtend, due, all_day, status, priority, percent_complete,
                        completed_at, categories_json, rrule, '[]', is_daily_default,
                        journal_date, raw_ical, etag, href, sync_status, created_at, updated_at
                     FROM items_old;
                     DROP TABLE items_old;",
                )
                .map_err(|e| e.to_string())?;
        } else {
            self.conn
                .execute_batch(ITEMS_DDL)
                .map_err(|e| e.to_string())?;
        }

        self.conn
            .execute_batch(
                "CREATE INDEX IF NOT EXISTS idx_items_kind ON items(kind);
                 CREATE INDEX IF NOT EXISTS idx_items_calendar ON items(calendar_id);
                 CREATE INDEX IF NOT EXISTS idx_items_journal_date ON items(journal_date);",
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
        self.conn
            .execute(
                "DELETE FROM pending_remote_deletes WHERE calendar_id = ?1",
                params![calendar_id],
            )
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    fn map_item_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<CalItem> {
        let rid: String = row.get(1)?;
        let cats_json: String = row.get(15)?;
        let ex_json: String = row.get(17)?;
        Ok(CalItem {
            uid: row.get(0)?,
            recurrence_id: if rid.is_empty() { None } else { Some(rid) },
            calendar_id: row.get(2)?,
            kind: row.get(3)?,
            summary: row.get(4)?,
            description: row.get(5)?,
            location: row.get(6)?,
            dtstart: row.get(7)?,
            dtend: row.get(8)?,
            due: row.get(9)?,
            all_day: row.get::<_, i32>(10)? != 0,
            status: row.get(11)?,
            priority: row.get(12)?,
            percent_complete: row.get(13)?,
            completed_at: row.get(14)?,
            categories: serde_json::from_str(&cats_json).unwrap_or_default(),
            rrule: row.get(16)?,
            exdates: serde_json::from_str(&ex_json).unwrap_or_default(),
            is_daily_default: row.get::<_, i32>(18)? != 0,
            journal_date: row.get(19)?,
            raw_ical: row.get(20)?,
            etag: row.get(21)?,
            href: row.get(22)?,
            sync_status: row.get(23)?,
            created_at: row.get(24)?,
            updated_at: row.get(25)?,
        })
    }

    pub fn list_items(&self, calendar_id: Option<&str>) -> Result<Vec<CalItem>, String> {
        let sql = if calendar_id.is_some() {
            format!("SELECT {ITEM_COLS} FROM items WHERE sync_status != 'deleted' AND calendar_id = ?1 ORDER BY updated_at DESC")
        } else {
            format!("SELECT {ITEM_COLS} FROM items WHERE sync_status != 'deleted' ORDER BY updated_at DESC")
        };
        let mut stmt = self.conn.prepare(&sql).map_err(|e| e.to_string())?;
        let items = if let Some(cid) = calendar_id {
            stmt.query_map(params![cid], Self::map_item_row)
                .map_err(|e| e.to_string())?
                .collect::<Result<Vec<_>, _>>()
        } else {
            stmt.query_map([], Self::map_item_row)
                .map_err(|e| e.to_string())?
                .collect::<Result<Vec<_>, _>>()
        };
        items.map_err(|e| e.to_string())
    }

    /// Includes `sync_status = 'deleted'` tombstones so CalDAV sync can push DELETEs.
    pub fn list_all_items_for_calendar(&self, calendar_id: &str) -> Result<Vec<CalItem>, String> {
        let sql = format!("SELECT {ITEM_COLS} FROM items WHERE calendar_id = ?1");
        let mut stmt = self.conn.prepare(&sql).map_err(|e| e.to_string())?;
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
        item.raw_ical = Some(format!(
            "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Valdav//EN\r\n{}\r\nEND:VCALENDAR",
            serialize_component(&item)
        ));
        write_item(&self.conn, &item)?;
        Ok(item)
    }

    /// Applies a CalDAV sync result. A series (master + overrides) is replaced as a
    /// unit. Series edited locally while the network round-trip was in flight
    /// (their `updated_at` no longer matches `snapshot`) are left untouched so
    /// the newer local edit wins and is uploaded on the next sync.
    pub fn apply_caldav_sync(
        &mut self,
        calendar_id: &str,
        synced_items: Vec<CalItem>,
        removed_uids: Vec<String>,
        snapshot: &HashMap<String, String>,
    ) -> Result<(), String> {
        let tx = self.conn.transaction().map_err(|e| e.to_string())?;

        let mut touched: HashSet<String> = removed_uids.into_iter().collect();
        for item in &synced_items {
            touched.insert(item.uid.clone());
        }

        let mut skip: HashSet<String> = HashSet::new();
        for uid in &touched {
            let current: Option<String> = tx
                .query_row(
                    "SELECT MAX(updated_at) FROM items WHERE uid = ?1 AND calendar_id = ?2",
                    params![uid, calendar_id],
                    |r| r.get(0),
                )
                .optional()
                .map_err(|e| e.to_string())?
                .flatten();
            if current.as_deref() != snapshot.get(uid).map(|s| s.as_str()) {
                skip.insert(uid.clone());
            }
        }

        for uid in touched.iter().filter(|u| !skip.contains(*u)) {
            tx.execute(
                "DELETE FROM items WHERE uid = ?1 AND calendar_id = ?2",
                params![uid, calendar_id],
            )
            .map_err(|e| e.to_string())?;
        }
        for mut item in synced_items {
            if skip.contains(&item.uid) {
                continue;
            }
            item.calendar_id = calendar_id.to_string();
            item.sync_status = "synced".to_string();
            write_item(&tx, &item)?;
        }
        tx.commit().map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn list_pending_deletes(
        &self,
        calendar_id: &str,
    ) -> Result<Vec<(String, Option<String>)>, String> {
        let mut stmt = self
            .conn
            .prepare("SELECT href, etag FROM pending_remote_deletes WHERE calendar_id = ?1")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(params![calendar_id], |r| Ok((r.get(0)?, r.get(1)?)))
            .map_err(|e| e.to_string())?;
        rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
    }

    pub fn clear_pending_deletes(&self, calendar_id: &str, hrefs: &[String]) -> Result<(), String> {
        for href in hrefs {
            self.conn
                .execute(
                    "DELETE FROM pending_remote_deletes WHERE calendar_id = ?1 AND href = ?2",
                    params![calendar_id, href],
                )
                .map_err(|e| e.to_string())?;
        }
        Ok(())
    }

    /// Moves a whole series (master + overrides) to another calendar. If it was
    /// already on a CalDAV server, the old server copy is queued for deletion
    /// and the item is re-created in the target calendar on the next sync.
    pub fn move_item(&self, uid: &str, target_calendar_id: &str) -> Result<(), String> {
        let rows: Vec<(String, String, String, Option<String>, Option<String>)> = {
            let mut stmt = self
                .conn
                .prepare("SELECT calendar_id, kind, sync_status, href, etag FROM items WHERE uid = ?1")
                .map_err(|e| e.to_string())?;
            let it = stmt
                .query_map(params![uid], |r| {
                    Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?))
                })
                .map_err(|e| e.to_string())?;
            it.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())?
        };
        let first = rows.first().ok_or_else(|| "Item not found.".to_string())?;
        let source_id = first.0.clone();
        let kind = first.1.clone();
        if source_id == target_calendar_id {
            return Ok(());
        }
        if rows.iter().any(|r| r.2 == "deleted") {
            return Err("This item is being deleted and cannot be moved.".to_string());
        }

        let source = self
            .get_calendar(&source_id)?
            .ok_or_else(|| "Source calendar not found.".to_string())?;
        let target = self
            .get_calendar(target_calendar_id)?
            .ok_or_else(|| "Target calendar not found.".to_string())?;
        if source.read_only {
            return Err(format!("\"{}\" is read-only, so items cannot be moved out of it.", source.name));
        }
        if target.read_only {
            return Err(format!("\"{}\" is read-only, so items cannot be moved into it.", target.name));
        }
        if !target.supported_components.is_empty()
            && !target.supported_components.iter().any(|c| c == &kind)
        {
            return Err(format!("\"{}\" does not accept {} items.", target.name, kind));
        }

        if source.source_type == "caldav" {
            if let Some((_, _, _, Some(href), etag)) = rows
                .iter()
                .find(|r| r.3.is_some() && (r.2 == "synced" || r.2 == "dirty"))
            {
                self.conn
                    .execute(
                        "INSERT OR REPLACE INTO pending_remote_deletes (calendar_id, href, etag) VALUES (?1, ?2, ?3)",
                        params![source_id, href, etag],
                    )
                    .map_err(|e| e.to_string())?;
            }
        }

        let now = Utc::now().to_rfc3339();
        self.conn
            .execute(
                "UPDATE items SET calendar_id = ?2, href = NULL, etag = NULL,
                        sync_status = 'local', updated_at = ?3
                 WHERE uid = ?1",
                params![uid, target_calendar_id, now],
            )
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn replace_feed_items(
        &mut self,
        calendar_id: &str,
        incoming: Vec<CalItem>,
    ) -> Result<(usize, usize), String> {
        let tx = self.conn.transaction().map_err(|e| e.to_string())?;

        let existing: Vec<(String, String)> = {
            let mut stmt = tx
                .prepare("SELECT uid, recurrence_id FROM items WHERE calendar_id = ?1")
                .map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map(params![calendar_id], |r| {
                    Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
                })
                .map_err(|e| e.to_string())?;
            rows.collect::<Result<Vec<_>, _>>()
                .map_err(|e| e.to_string())?
        };

        let incoming_keys: HashSet<(String, String)> = incoming
            .iter()
            .map(|i| (i.uid.clone(), i.recurrence_id.clone().unwrap_or_default()))
            .collect();
        let mut removed_count = 0usize;
        for (uid, rid) in existing {
            if !incoming_keys.contains(&(uid.clone(), rid.clone())) {
                tx.execute(
                    "DELETE FROM items WHERE uid = ?1 AND recurrence_id = ?2 AND calendar_id = ?3",
                    params![uid, rid, calendar_id],
                )
                .map_err(|e| e.to_string())?;
                removed_count += 1;
            }
        }

        let imported_count = incoming.len();
        for mut item in incoming {
            item.calendar_id = calendar_id.to_string();
            item.sync_status = "synced".to_string();
            write_item(&tx, &item)?;
        }

        // `event_checks` is untouched during feed refresh so local checkboxes survive.
        tx.commit().map_err(|e| e.to_string())?;
        Ok((imported_count, removed_count))
    }

    /// Deletes a whole series (master + overrides). Previously synced items are
    /// tombstoned so the next CalDAV sync can push the DELETE.
    pub fn delete_item(&self, uid: &str) -> Result<(), String> {
        let row: Option<(String, Option<String>)> = self
            .conn
            .query_row(
                "SELECT sync_status, href FROM items WHERE uid = ?1 ORDER BY recurrence_id LIMIT 1",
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
