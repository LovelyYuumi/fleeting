use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Note {
    pub id: String,
    pub title: String,
    pub content_md: String,
    pub plain_text: String,
    pub excerpt: String,
    pub is_pinned: bool,
    pub is_archived: bool,
    pub todo_total: i64,
    pub todo_done: i64,
    pub word_count: i64,
    pub has_image: bool,
    pub tags: Vec<String>,
    pub content_hash: String,
    pub sync_version: i64,
    pub created_at: i64,
    pub updated_at: i64,
    pub deleted_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteSummary {
    pub id: String,
    pub title: String,
    pub excerpt: String,
    pub is_pinned: bool,
    pub todo_total: i64,
    pub todo_done: i64,
    pub word_count: i64,
    pub has_image: bool,
    pub tags: Vec<String>,
    pub created_at: i64,
    pub updated_at: i64,
    pub deleted_at: Option<i64>,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct NoteCursor {
    pub pinned: bool,
    pub time: i64,
    pub id: String,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct NoteFilter {
    /// "all" | "pinned" | "todos" | "trash"
    pub view: Option<String>,
    /// Filter by tag (matches exact tag or nested descendants like "work/*")
    pub tag: Option<String>,
    /// "updated" | "created"
    pub sort_by: Option<String>,
    pub query: Option<String>,
    pub since: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchResult {
    pub id: String,
    pub title: String,
    pub excerpt: String,
    pub tags: Vec<String>,
    pub is_pinned: bool,
    pub updated_at: i64,
    pub score: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TagCount {
    pub total_count: i64,
    pub name: String,
    pub count: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SidebarCounts {
    pub untagged: i64,
    pub all: i64,
    pub pinned: i64,
    pub todos: i64,
    pub trash: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteRevision {
    pub id: i64,
    pub note_id: String,
    pub content_md: String,
    pub content_hash: String,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    /// "system" | "light" | "dark" | "prism" | "sakura" | "sonar" | "eclipse"
    pub theme: String,
    #[serde(default = "default_theme_motion")]
    pub theme_motion: bool,
    /// "zh-CN" | "en-US"
    pub language: String,
    /// 14 | 15 | 16 | 17
    pub font_size: i64,
    /// Global shortcut for Quick Capture window (e.g. "Control+Alt+N")
    pub quick_capture_shortcut: String,
    /// Global shortcut for Main Workspace window (e.g. "Control+Alt+M")
    pub main_window_shortcut: String,
    pub autostart: bool,
    pub left_sidebar_open: bool,
    pub list_pane_open: bool,
    pub right_sidebar_open: bool,
}

fn default_theme_motion() -> bool {
    true
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            theme: "system".to_string(),
            theme_motion: default_theme_motion(),
            language: "zh-CN".to_string(),
            font_size: 16,
            quick_capture_shortcut: "Control+Alt+N".to_string(),
            main_window_shortcut: "Control+Alt+M".to_string(),
            autostart: false,
            left_sidebar_open: true,
            list_pane_open: true,
            right_sidebar_open: false,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AttachmentInfo {
    pub id: String,
    pub filename: String,
    pub asset_uri: String,
    pub file_path: String,
    pub mime_type: String,
    pub byte_size: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    pub version: String,
    pub data_dir: String,
    pub attachments_dir: String,
    pub platform: String,
    pub needs_onboarding: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportResult {
    pub path: String,
    pub note_count: usize,
    pub attachment_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportResult {
    pub imported_count: usize,
    pub skipped_count: usize,
    pub missing_images: usize,
    pub note_ids: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NotesChangedEvent {
    pub kind: String,
    pub note_id: Option<String>,
    pub source_window: Option<String>,
}

#[cfg(test)]
mod tests {
    use super::{AppInfo, AppSettings, NotesChangedEvent};
    use serde_json::{json, to_value};

    #[test]
    fn app_info_serializes_needs_onboarding_as_a_camel_case_boolean() {
        let info = AppInfo {
            version: String::new(),
            data_dir: String::new(),
            attachments_dir: String::new(),
            platform: String::new(),
            needs_onboarding: true,
        };
        let encoded = to_value(info).unwrap();
        assert_eq!(encoded["needsOnboarding"], json!(true));
        assert!(encoded.get("needs_onboarding").is_none());
    }

    #[test]
    fn legacy_settings_keep_existing_preferences_and_default_to_motion() {
        let mut legacy = to_value(AppSettings::default()).unwrap();
        let fields = legacy.as_object_mut().unwrap();
        fields.remove("themeMotion");
        fields.insert("theme".into(), json!("dark"));
        fields.insert("language".into(), json!("en-US"));
        fields.insert("quickCaptureShortcut".into(), json!("Control+Alt+Q"));
        let mut settings: AppSettings = serde_json::from_value(legacy).unwrap();
        assert_eq!(settings.theme, "dark");
        assert_eq!(settings.language, "en-US");
        assert_eq!(settings.quick_capture_shortcut, "Control+Alt+Q");
        assert!(settings.theme_motion);

        settings.theme = "eclipse".into();
        settings.theme_motion = false;
        let encoded = to_value(settings).unwrap();
        assert_eq!(encoded["theme"], "eclipse");
        assert_eq!(encoded["themeMotion"], false);
    }

    #[test]
    fn notes_changed_event_serializes_source_window_or_null() {
        for source_window in [Some("pinned-note"), None] {
            let event = NotesChangedEvent {
                kind: "updated".into(),
                note_id: Some("note-id".into()),
                source_window: source_window.map(str::to_string),
            };
            assert_eq!(
                to_value(event).unwrap(),
                json!({"kind": "updated", "noteId": "note-id", "sourceWindow": source_window})
            );
        }
    }
}
