use crate::db::Database;
use crate::error::AppResult;
use crate::models::AppSettings;
use rusqlite::params;

const SETTINGS_KEY: &str = "app_settings_json";
const DRAFT_KEY: &str = "quick_capture_draft";

impl Database {
    pub fn get_settings(&self) -> AppResult<AppSettings> {
        let conn = self.conn.lock().unwrap();
        let raw: Option<String> = conn
            .query_row(
                "SELECT value FROM app_settings WHERE key = ?1",
                params![SETTINGS_KEY],
                |row| row.get(0),
            )
            .ok();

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
            .ok();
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
