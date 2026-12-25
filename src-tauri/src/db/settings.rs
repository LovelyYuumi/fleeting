use super::{Database, INITIALIZED_KEY};
use crate::error::AppResult;
use crate::models::{
    AppSettings, AutoBackupConfig, PinnedWindowState, SavedFilter, UserTemplate, WorkspacePrefs,
};
use rusqlite::{params, OptionalExtension};
use std::collections::HashMap;

const SETTINGS_KEY: &str = "app_settings_json";
pub(super) const DRAFT_KEY: &str = "quick_capture_draft";
const ONBOARDING_KEY: &str = "onboarding_pending";
pub(crate) const TEMPLATES_KEY: &str = "user_templates_json";
const SAVED_FILTERS_KEY: &str = "saved_filters_json";
const FOLDED_HEADINGS_KEY: &str = "folded_headings_json";
const AUTO_BACKUP_KEY: &str = "auto_backup_config_json";
const PINNED_WINDOWS_KEY: &str = "pinned_window_states_json";

impl Database {
    pub(super) fn is_fresh_install(&self) -> AppResult<bool> {
        let conn = self.conn.lock().unwrap();
        let fresh = conn.query_row(
            "SELECT NOT EXISTS(SELECT 1 FROM app_settings WHERE key IN (?1, ?2, ?3))
                AND NOT EXISTS(SELECT 1 FROM notes)",
            params![INITIALIZED_KEY, SETTINGS_KEY, DRAFT_KEY],
            |row| row.get(0),
        )?;
        Ok(fresh)
    }

    pub(super) fn initialize_onboarding(&self, fresh_install: bool) -> AppResult<()> {
        let conn = self.conn.lock().unwrap();
        let now = chrono::Utc::now().timestamp_millis();
        conn.execute(
            "INSERT INTO app_settings (key, value, updated_at) VALUES (?1, ?2, ?3)
             ON CONFLICT(key) DO NOTHING",
            params![ONBOARDING_KEY, fresh_install.to_string(), now],
        )?;
        Ok(())
    }

    pub fn needs_onboarding(&self) -> AppResult<bool> {
        let conn = self.conn.lock().unwrap();
        let raw: String = conn.query_row(
            "SELECT value FROM app_settings WHERE key = ?1",
            params![ONBOARDING_KEY],
            |row| row.get(0),
        )?;
        Ok(serde_json::from_str(&raw)?)
    }

    pub fn set_onboarding_pending(&self, pending: bool) -> AppResult<()> {
        let conn = self.conn.lock().unwrap();
        let now = chrono::Utc::now().timestamp_millis();
        conn.execute(
            "INSERT INTO app_settings (key, value, updated_at) VALUES (?1, ?2, ?3)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
            params![ONBOARDING_KEY, pending.to_string(), now],
        )?;
        Ok(())
    }

    pub fn get_settings(&self) -> AppResult<AppSettings> {
        let conn = self.conn.lock().unwrap();
        let raw: Option<String> = conn
            .query_row(
                "SELECT value FROM app_settings WHERE key = ?1",
                params![SETTINGS_KEY],
                |row| row.get(0),
            )
            .optional()?;

        match raw {
            Some(json) => Ok(serde_json::from_str(&json).unwrap_or_default()),
            None => Ok(AppSettings::default()),
        }
    }

    pub fn update_settings(&self, settings: &AppSettings) -> AppResult<AppSettings> {
        let conn = self.conn.lock().unwrap();
        let json = serde_json::to_string(settings)?;
        let now = chrono::Utc::now().timestamp_millis();
        conn.execute(
            "INSERT OR REPLACE INTO app_settings (key, value, updated_at) VALUES (?1, ?2, ?3)",
            params![SETTINGS_KEY, json, now],
        )?;
        Ok(settings.clone())
    }

    pub fn get_draft(&self) -> AppResult<String> {
        let conn = self.conn.lock().unwrap();
        let val: Option<String> = conn
            .query_row(
                "SELECT value FROM app_settings WHERE key = ?1",
                params![DRAFT_KEY],
                |row| row.get(0),
            )
            .optional()?;
        Ok(val.unwrap_or_default())
    }

    pub fn save_draft(&self, content: &str) -> AppResult<()> {
        let conn = self.conn.lock().unwrap();
        let now = chrono::Utc::now().timestamp_millis();
        conn.execute(
            "INSERT OR REPLACE INTO app_settings (key, value, updated_at) VALUES (?1, ?2, ?3)",
            params![DRAFT_KEY, content, now],
        )?;
        Ok(())
    }

    fn read_json_setting<T: serde::de::DeserializeOwned + Default>(&self, key: &str) -> AppResult<T> {
        let conn = self.read_conn();
        let raw: Option<String> = conn
            .query_row(
                "SELECT value FROM app_settings WHERE key = ?1",
                params![key],
                |row| row.get(0),
            )
            .optional()?;
        Ok(raw
            .and_then(|json| serde_json::from_str(&json).ok())
            .unwrap_or_default())
    }

    fn write_json_setting<T: serde::Serialize>(&self, key: &str, value: &T) -> AppResult<()> {
        let conn = self.conn.lock().unwrap();
        let json = serde_json::to_string(value)?;
        let now = chrono::Utc::now().timestamp_millis();
        conn.execute(
            "INSERT OR REPLACE INTO app_settings (key, value, updated_at) VALUES (?1, ?2, ?3)",
            params![key, json, now],
        )?;
        Ok(())
    }

    pub fn get_workspace_prefs(&self) -> AppResult<WorkspacePrefs> {
        Ok(WorkspacePrefs {
            templates: self.read_json_setting(TEMPLATES_KEY)?,
            saved_filters: self.read_json_setting(SAVED_FILTERS_KEY)?,
            folded_headings: self.read_json_setting(FOLDED_HEADINGS_KEY)?,
            auto_backup: self.read_json_setting(AUTO_BACKUP_KEY)?,
            pinned_windows: self.read_json_setting(PINNED_WINDOWS_KEY)?,
        })
    }

    pub fn save_templates(&self, templates: &[UserTemplate]) -> AppResult<()> {
        self.write_json_setting(TEMPLATES_KEY, &templates)
    }

    pub fn save_saved_filters(&self, filters: &[SavedFilter]) -> AppResult<()> {
        self.write_json_setting(SAVED_FILTERS_KEY, &filters)
    }

    pub fn save_folded_headings(&self, note_id: &str, headings: &[usize]) -> AppResult<()> {
        let conn = self.conn.lock().unwrap();
        let mut map: HashMap<String, Vec<usize>> = conn
            .query_row(
                "SELECT value FROM app_settings WHERE key = ?1",
                params![FOLDED_HEADINGS_KEY],
                |row| row.get::<_, String>(0),
            )
            .optional()?
            .and_then(|json| serde_json::from_str(&json).ok())
            .unwrap_or_default();
        if headings.is_empty() {
            map.remove(note_id);
        } else {
            map.insert(note_id.to_string(), headings.to_vec());
        }
        let json = serde_json::to_string(&map)?;
        let now = chrono::Utc::now().timestamp_millis();
        conn.execute(
            "INSERT OR REPLACE INTO app_settings (key, value, updated_at) VALUES (?1, ?2, ?3)",
            params![FOLDED_HEADINGS_KEY, json, now],
        )?;
        Ok(())
    }

    pub fn save_auto_backup_config(&self, config: &AutoBackupConfig) -> AppResult<()> {
        self.write_json_setting(AUTO_BACKUP_KEY, config)
    }

    pub fn get_pinned_window_state(&self, note_id: &str) -> AppResult<Option<PinnedWindowState>> {
        let map: HashMap<String, PinnedWindowState> =
            self.read_json_setting(PINNED_WINDOWS_KEY)?;
        Ok(map.get(note_id).cloned().or_else(|| map.get("_last").cloned()))
    }

    pub fn get_pinned_window_state_exact(
        &self,
        note_id: &str,
    ) -> AppResult<Option<PinnedWindowState>> {
        let map: HashMap<String, PinnedWindowState> =
            self.read_json_setting(PINNED_WINDOWS_KEY)?;
        Ok(map.get(note_id).cloned())
    }

    pub fn save_pinned_window_state(
        &self,
        note_id: &str,
        state: &PinnedWindowState,
    ) -> AppResult<()> {
        let conn = self.conn.lock().unwrap();
        let mut map: HashMap<String, PinnedWindowState> = conn
            .query_row(
                "SELECT value FROM app_settings WHERE key = ?1",
                params![PINNED_WINDOWS_KEY],
                |row| row.get::<_, String>(0),
            )
            .optional()?
            .and_then(|json| serde_json::from_str(&json).ok())
            .unwrap_or_default();
        let clamped = PinnedWindowState {
            opacity: state.opacity.clamp(72, 100),
            ..state.clone()
        };
        map.insert(note_id.to_string(), clamped.clone());
        map.insert("_last".to_string(), clamped);
        let json = serde_json::to_string(&map)?;
        let now = chrono::Utc::now().timestamp_millis();
        conn.execute(
            "INSERT OR REPLACE INTO app_settings (key, value, updated_at) VALUES (?1, ?2, ?3)",
            params![PINNED_WINDOWS_KEY, json, now],
        )?;
        Ok(())
    }
}
