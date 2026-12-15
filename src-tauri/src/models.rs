use serde::{Deserialize, Serialize};

pub const DEFAULT_CALENDAR_ID: &str = "local-personal";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Calendar {
    pub id: String,
    pub name: String,
    pub color: String,
    pub source_type: String, // "local" | "ics_feed" | "caldav"
    pub feed_url: Option<String>,
    pub caldav_username: Option<String>,
    pub caldav_password: Option<String>,
    #[serde(default = "default_components")]
    pub supported_components: Vec<String>,
    pub read_only: bool,
    pub enabled: bool,
    pub ctag: Option<String>,
    pub sync_token: Option<String>,
    pub last_synced_at: Option<String>,
    pub last_error: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

fn default_components() -> Vec<String> {
    vec![
        "VEVENT".to_string(),
        "VTODO".to_string(),
        "VJOURNAL".to_string(),
    ]
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CalItem {
    pub uid: String,
    pub calendar_id: String,
    pub kind: String, // "VEVENT" | "VTODO" | "VJOURNAL"
    pub summary: String,
    pub description: String,
    pub location: Option<String>,
    pub dtstart: Option<String>,
    pub dtend: Option<String>,
    pub due: Option<String>,
    pub all_day: bool,
    pub status: Option<String>,
    pub priority: i32,
    pub percent_complete: i32,
    pub completed_at: Option<String>,
    pub categories: Vec<String>,
    pub rrule: Option<String>,
    #[serde(default)]
    pub recurrence_id: Option<String>,
    #[serde(default)]
    pub exdates: Vec<String>,
    pub is_daily_default: bool,
    pub journal_date: Option<String>,
    pub raw_ical: Option<String>,
    pub etag: Option<String>,
    pub href: Option<String>,
    pub sync_status: String, // "local" | "dirty" | "synced" | "deleted"
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EventCheck {
    pub event_uid: String,
    pub occurrence_key: String,
    pub state: String, // "checked" | "unchecked"
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SyncFeedResult {
    pub calendar: Calendar,
    pub imported_count: usize,
    pub removed_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DiscoveredCaldavCalendar {
    pub url: String,
    pub name: String,
    pub color: String,
    pub ctag: Option<String>,
    pub components: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CaldavSyncResult {
    pub calendar: Calendar,
    pub pushed_count: usize,
    pub pulled_count: usize,
    pub deleted_count: usize,
    #[serde(default)]
    pub skipped_count: usize,
    #[serde(default)]
    pub skipped_kinds: Vec<String>,
}
