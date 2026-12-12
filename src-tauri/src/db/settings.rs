use super::{Database, INITIALIZED_KEY};
use crate::error::AppResult;
use crate::models::AppSettings;
use rusqlite::{params, OptionalExtension};

const SETTINGS_KEY: &str = "app_settings_json";
pub(super) const DRAFT_KEY: &str = "quick_capture_draft";
const ONBOARDING_KEY: &str = "onboarding_pending";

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
}
