mod caldav;
mod db;
mod ical;
mod models;

use chrono::Utc;
use std::sync::Mutex;
use tauri::{Manager, State};

use crate::caldav::{discover_caldav_calendars, rename_caldav_calendar, sync_caldav_calendar};
use std::collections::HashMap;
use crate::db::Database;
use crate::ical::{parse_ics, serialize_items_to_ics};
use crate::models::{
    CalItem, CaldavSyncResult, Calendar, DiscoveredCaldavCalendar, EventCheck, SyncFeedResult,
    DEFAULT_CALENDAR_ID,
};

struct AppState {
    db: Mutex<Database>,
}

#[tauri::command]
fn list_calendars(state: State<AppState>) -> Result<Vec<Calendar>, String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    db.list_calendars()
}

#[tauri::command]
fn upsert_calendar(state: State<AppState>, calendar: Calendar) -> Result<Calendar, String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    db.upsert_calendar(calendar)
}

#[tauri::command]
fn delete_calendar(state: State<AppState>, calendar_id: String) -> Result<(), String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    db.delete_calendar(&calendar_id)
}

#[tauri::command]
fn list_items(state: State<AppState>) -> Result<Vec<CalItem>, String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    db.list_items(None)
}

#[tauri::command]
fn upsert_item(state: State<AppState>, item: CalItem) -> Result<CalItem, String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    db.upsert_item(item)
}

#[tauri::command]
fn delete_item(state: State<AppState>, uid: String) -> Result<(), String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    db.delete_item(&uid)
}

#[tauri::command]
fn list_event_checks(state: State<AppState>) -> Result<Vec<EventCheck>, String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    db.list_event_checks()
}

#[tauri::command]
fn set_event_check(
    app_state: State<AppState>,
    event_uid: String,
    occurrence_key: String,
    check_state: String,
) -> Result<EventCheck, String> {
    let db = app_state.db.lock().map_err(|e| e.to_string())?;
    db.set_event_check(&event_uid, &occurrence_key, &check_state)
}

#[tauri::command]
fn clear_event_check(
    state: State<AppState>,
    event_uid: String,
    occurrence_key: String,
) -> Result<(), String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    db.clear_event_check(&event_uid, &occurrence_key)
}

#[tauri::command]
async fn sync_ics_feed(
    state: State<'_, AppState>,
    calendar_id: String,
) -> Result<SyncFeedResult, String> {
    let cal = {
        let db = state.db.lock().map_err(|e| e.to_string())?;
        db.get_calendar(&calendar_id)?
            .ok_or_else(|| format!("Calendar not found: {calendar_id}"))?
    };

    let feed_url = cal
        .feed_url
        .clone()
        .filter(|u| !u.trim().is_empty())
        .ok_or_else(|| "Calendar does not have an .ics feed URL configured.".to_string())?;

    let client = reqwest::Client::builder()
        .user_agent("Valdav/0.1 (RFC5545)")
        .build()
        .map_err(|e| e.to_string())?;

    let fetch_result = async {
        let resp = client
            .get(&feed_url)
            .send()
            .await
            .map_err(|e| format!("Network error fetching feed: {e}"))?;
        if !resp.status().is_success() {
            return Err(format!("Feed returned HTTP {}", resp.status()));
        }
        resp.text()
            .await
            .map_err(|e| format!("Failed reading feed response: {e}"))
    }
    .await;

    match fetch_result {
        Ok(ics_text) => {
            let parsed = parse_ics(&ics_text, &calendar_id);
            let mut db = state.db.lock().map_err(|e| e.to_string())?;
            let (imported_count, removed_count) =
                db.replace_feed_items(&calendar_id, parsed.items)?;

            let mut updated_cal = cal;
            if updated_cal.name.trim().is_empty() {
                if let Some(remote_name) = parsed.calendar_name {
                    updated_cal.name = remote_name;
                }
            }
            updated_cal.last_synced_at = Some(Utc::now().to_rfc3339());
            updated_cal.last_error = None;
            let saved_cal = db.upsert_calendar(updated_cal)?;

            Ok(SyncFeedResult {
                calendar: saved_cal,
                imported_count,
                removed_count,
            })
        }
        Err(err_msg) => {
            if let Ok(db) = state.db.lock() {
                let mut failed = cal;
                failed.last_error = Some(err_msg.clone());
                let _ = db.upsert_calendar(failed);
            }
            Err(err_msg)
        }
    }
}

#[tauri::command]
async fn discover_caldav(
    server_url: String,
    username: String,
    password: String,
) -> Result<Vec<DiscoveredCaldavCalendar>, String> {
    discover_caldav_calendars(&server_url, &username, &password).await
}

#[tauri::command]
async fn sync_caldav(
    state: State<'_, AppState>,
    calendar_id: String,
) -> Result<CaldavSyncResult, String> {
    let (cal, local_items, pending) = {
        let db = state.db.lock().map_err(|e| e.to_string())?;
        let cal = db
            .get_calendar(&calendar_id)?
            .ok_or_else(|| format!("Calendar not found: {calendar_id}"))?;
        let items = db.list_all_items_for_calendar(&calendar_id)?;
        let pending = db.list_pending_deletes(&calendar_id)?;
        (cal, items, pending)
    };

    // Remember each series' last-modified time so edits made while the
    // network round-trip is in flight are not overwritten.
    let mut snapshot: HashMap<String, String> = HashMap::new();
    for it in &local_items {
        let e = snapshot.entry(it.uid.clone()).or_default();
        if it.updated_at > *e {
            *e = it.updated_at.clone();
        }
    }

    match sync_caldav_calendar(&cal, local_items, pending).await {
        Ok(outcome) => {
            let mut db = state.db.lock().map_err(|e| e.to_string())?;
            db.apply_caldav_sync(&calendar_id, outcome.synced_items, outcome.removed_uids, &snapshot)?;
            db.clear_pending_deletes(&calendar_id, &outcome.deleted_pending)?;

            // Re-read so a rename made during the sync is not overwritten
            let mut updated_cal = db.get_calendar(&calendar_id)?.unwrap_or(cal);
            updated_cal.last_synced_at = Some(Utc::now().to_rfc3339());
            updated_cal.last_error = if outcome.skipped_count > 0 {
                Some(format!(
                    "Not uploaded: {} item(s) of type {} because this calendar does not accept them. Move them to another calendar.",
                    outcome.skipped_count,
                    outcome.skipped_kinds.join(", ")
                ))
            } else {
                None
            };
            let saved_cal = db.upsert_calendar(updated_cal)?;

            Ok(CaldavSyncResult {
                calendar: saved_cal,
                pushed_count: outcome.pushed_count,
                pulled_count: outcome.pulled_count,
                deleted_count: outcome.deleted_count,
                skipped_count: outcome.skipped_count,
                skipped_kinds: outcome.skipped_kinds,
            })
        }
        Err(err_msg) => {
            if let Ok(db) = state.db.lock() {
                if let Ok(Some(mut failed)) = db.get_calendar(&calendar_id) {
                    failed.last_error = Some(err_msg.clone());
                    let _ = db.upsert_calendar(failed);
                }
            }
            Err(err_msg)
        }
    }
}

#[tauri::command]
fn move_item(
    state: State<AppState>,
    uid: String,
    target_calendar_id: String,
) -> Result<(), String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    db.move_item(&uid, &target_calendar_id)
}

#[tauri::command]
async fn rename_caldav(
    state: State<'_, AppState>,
    calendar_id: String,
    name: String,
) -> Result<(), String> {
    let cal = {
        let db = state.db.lock().map_err(|e| e.to_string())?;
        db.get_calendar(&calendar_id)?
            .ok_or_else(|| format!("Calendar not found: {calendar_id}"))?
    };
    rename_caldav_calendar(&cal, &name).await
}

#[tauri::command]
fn import_ics(
    state: State<AppState>,
    ics_text: String,
    calendar_id: Option<String>,
) -> Result<usize, String> {
    let cid = calendar_id.unwrap_or_else(|| DEFAULT_CALENDAR_ID.to_string());
    let parsed = parse_ics(&ics_text, &cid);
    let count = parsed.items.len();
    let db = state.db.lock().map_err(|e| e.to_string())?;
    for item in parsed.items {
        db.upsert_item(item)?;
    }
    Ok(count)
}

#[tauri::command]
fn export_ics(state: State<AppState>, calendar_id: Option<String>) -> Result<String, String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    let items = db.list_items(calendar_id.as_deref())?;
    Ok(serialize_items_to_ics(&items, "Valdav"))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let data_dir = app
                .path()
                .app_data_dir()
                .expect("failed to resolve app data dir");
            let db_path = data_dir.join("valdav.db");
            let db = Database::open(&db_path).expect("failed to initialize SQLite database");
            app.manage(AppState { db: Mutex::new(db) });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            list_calendars,
            upsert_calendar,
            delete_calendar,
            list_items,
            upsert_item,
            delete_item,
            list_event_checks,
            set_event_check,
            clear_event_check,
            sync_ics_feed,
            discover_caldav,
            sync_caldav,
            move_item,
            rename_caldav,
            import_ics,
            export_ics,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
