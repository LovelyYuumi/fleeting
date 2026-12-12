use std::collections::HashSet;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use semver::Version;
use serde::{Deserialize, Serialize};
use tauri::{ipc::Channel, AppHandle, Emitter, Manager, WebviewWindow};
use tauri_plugin_updater::{Config, Update, Updater, UpdaterExt};
use tokio::sync::{oneshot, Notify};
use tokio::time::{timeout, timeout_at, Instant as Deadline};
use uuid::Uuid;

const UPDATE_DISABLED: &str = "UPDATE_DISABLED";
const UPDATE_FAILED: &str = "UPDATE_FAILED";
const UPDATE_BUSY: &str = "UPDATE_BUSY";
const UPDATE_CHANGED: &str = "UPDATE_CHANGED";
pub(crate) const UPDATE_PENDING_EDITS: &str = "UPDATE_PENDING_EDITS";
const PREPARE_EVENT: &str = "fleeting://prepare-update";
const CANCEL_EVENT: &str = "fleeting://cancel-update";
const CHECK_TIMEOUT: Duration = Duration::from_secs(6);
const DOWNLOAD_TIMEOUT: Duration = Duration::from_secs(180);
const SAVE_TIMEOUT: Duration = Duration::from_secs(8);
const PROGRESS_INTERVAL: Duration = Duration::from_millis(100);

type UpdateResult<T> = Result<T, &'static str>;

pub(crate) fn init(app: &AppHandle) -> tauri::Result<()> {
    let enabled = configured(app.config().plugins.0.get("updater"));
    if enabled {
        app.plugin(
            tauri_plugin_updater::Builder::new()
                .default_version_comparator(|current, release| {
                    is_new_stable(&current, &release.version)
                })
                .build(),
        )?;
    }
    app.manage(UpdateState {
        enabled,
        ..Default::default()
    });
    Ok(())
}

fn configured(raw: Option<&serde_json::Value>) -> bool {
    let Some(config) = raw.and_then(|value| Config::deserialize(value).ok()) else {
        return false;
    };
    !config.pubkey.trim().is_empty()
        && !config.endpoints.is_empty()
        && config.endpoints.iter().all(|url| url.scheme() == "https")
        && !config.dangerous_insecure_transport_protocol
        && !config.dangerous_accept_invalid_certs
        && !config.dangerous_accept_invalid_hostnames
        && config.windows.is_none_or(|windows| {
            windows.install_mode.to_string() != "quiet" && windows.installer_args.is_empty()
        })
}

fn is_new_stable(current: &Version, candidate: &Version) -> bool {
    candidate.pre.is_empty() && candidate.cmp_precedence(current).is_gt()
}

fn main_only(window: &WebviewWindow) -> UpdateResult<()> {
    (window.label() == "main")
        .then_some(())
        .ok_or(UPDATE_FAILED)
}

fn checker(app: &AppHandle) -> UpdateResult<Updater> {
    app.updater_builder()
        .timeout(CHECK_TIMEOUT)
        .configure_client(|client| client.https_only(true))
        // Windows calls this before ShellExecuteW, which can fail (e.g. UAC cancellation).
        // Keep webviews alive so an installer launch failure can thaw their editors.
        .on_before_exit(|| {})
        .build()
        .map_err(|_| UPDATE_FAILED)
}

async fn fetch_update(checker: &Updater) -> UpdateResult<Option<Update>> {
    let update = timeout(CHECK_TIMEOUT, checker.check())
        .await
        .map_err(|_| UPDATE_FAILED)?
        .map_err(|_| UPDATE_FAILED)?;
    if update.as_ref().is_some_and(|update| {
        update.download_url.scheme() != "https" || update.signature.trim().is_empty()
    }) {
        return Err(UPDATE_FAILED);
    }
    Ok(update)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct UpdateCheck {
    enabled: bool,
    version: Option<String>,
}

#[tauri::command]
pub(crate) async fn check_app_update(window: WebviewWindow) -> UpdateResult<UpdateCheck> {
    main_only(&window)?;
    let enabled = window.state::<UpdateState>().enabled;
    let version = if enabled {
        fetch_update(&checker(window.app_handle())?)
            .await?
            .map(|update| update.version)
    } else {
        None
    };
    Ok(UpdateCheck { enabled, version })
}

#[derive(Serialize)]
#[serde(tag = "phase", rename_all = "lowercase")]
pub(crate) enum UpdateProgress {
    Downloading {
        received: u64,
        #[serde(skip_serializing_if = "Option::is_none")]
        total: Option<u64>,
    },
    Preparing,
    Installing,
}

#[tauri::command]
pub(crate) async fn install_app_update(
    window: WebviewWindow,
    version: String,
    on_progress: Channel<UpdateProgress>,
) -> UpdateResult<()> {
    main_only(&window)?;
    let app = window.app_handle().clone();
    if !app.state::<UpdateState>().enabled {
        return Err(UPDATE_DISABLED);
    }
    let requested = Version::parse(&version).map_err(|_| UPDATE_CHANGED)?;
    if version != requested.to_string() || !is_new_stable(&app.package_info().version, &requested) {
        return Err(UPDATE_CHANGED);
    }
    let job = InstallJob::acquire(&app)?;
    let checker = checker(&app)?;
    let selected = fetch_update(&checker)
        .await?
        .filter(|update| update.version == version)
        .ok_or(UPDATE_CHANGED)?;
    // Restoring the fresh manifest requires the signature to bind the announced version.
    // Otherwise a genuine but older signed package could be relabelled in the manifest.
    let mut update = checker
        .restore_update(selected.raw_json)
        .map_err(|_| UPDATE_FAILED)?
        .ok_or(UPDATE_CHANGED)?;
    update.timeout = Some(DOWNLOAD_TIMEOUT);
    let bytes = download_verified(&update, &on_progress).await?;

    let _ = on_progress.send(UpdateProgress::Preparing);
    let barrier = SaveBarrier::begin(&app).await?;
    barrier.wait().await?;
    tauri::async_runtime::spawn_blocking(move || {
        let _job = job;
        let barrier = barrier;
        let _ = on_progress.send(UpdateProgress::Installing);
        // Revalidate immediately before handing off to the installer, keeping the fence
        // and frozen editors alive until either the installer fails or the process exits.
        if !barrier.is_ready() {
            return Err(UPDATE_PENDING_EDITS);
        }
        update.install(bytes).map_err(|_| UPDATE_FAILED)?;
        #[cfg(not(windows))]
        app.restart();
        #[cfg(windows)]
        Ok(()) // Tauri's Windows installer exits the process on success.
    })
    .await
    .map_err(|_| UPDATE_FAILED)?
}

async fn download_verified(
    update: &Update,
    progress: &Channel<UpdateProgress>,
) -> UpdateResult<Vec<u8>> {
    let mut received = 0u64;
    let mut total = None;
    let mut last_sent = Instant::now();
    let _ = progress.send(UpdateProgress::Downloading { received, total });
    // Tauri verifies the artifact before returning the downloaded bytes.
    let bytes = update
        .download(
            |chunk, length| {
                received += chunk as u64;
                total = length;
                if last_sent.elapsed() >= PROGRESS_INTERVAL {
                    let _ = progress.send(UpdateProgress::Downloading { received, total });
                    last_sent = Instant::now();
                }
            },
            || {},
        )
        .await
        .map_err(|_| UPDATE_FAILED)?;
    let _ = progress.send(UpdateProgress::Downloading { received, total });
    Ok(bytes)
}

#[derive(Default)]
pub(crate) struct UpdateState {
    enabled: bool,
    installing: AtomicBool,
    exit_ready: AtomicBool,
    windows: Mutex<WindowState>,
    changed: Notify,
}

#[derive(Default)]
struct WindowState {
    pin_operations: usize,
    attempt: Option<Attempt>,
}

struct Attempt {
    id: String,
    participants: HashSet<String>,
    pending: HashSet<String>,
    failed: bool,
}

impl WindowState {
    fn begin(&mut self, id: String, participants: HashSet<String>) -> UpdateResult<()> {
        if self.attempt.is_some()
            || self.pin_operations != 0
            || !participants.contains("main")
            || !participants.contains("quick")
        {
            return Err(UPDATE_PENDING_EDITS);
        }
        self.attempt = Some(Attempt {
            id,
            pending: participants.clone(),
            participants,
            failed: false,
        });
        Ok(())
    }
}

impl Attempt {
    fn confirm(&mut self, id: &str, label: &str, ready: bool) -> bool {
        if self.id != id || !self.participants.contains(label) {
            return false;
        }
        if !ready {
            return !std::mem::replace(&mut self.failed, true);
        }
        self.pending.remove(label)
    }
}

impl UpdateState {
    pub(crate) fn fenced(&self) -> bool {
        self.windows.lock().unwrap().attempt.is_some()
    }

    pub(crate) fn begin_pin_operation(&self) -> Option<PinOperation<'_>> {
        let mut windows = self.windows.lock().unwrap();
        if windows.attempt.is_some() {
            return None;
        }
        windows.pin_operations += 1;
        Some(PinOperation(self))
    }

    pub(crate) fn window_destroyed(&self, label: &str) {
        if let Some(attempt) = self.windows.lock().unwrap().attempt.as_mut() {
            if attempt.participants.contains(label) {
                attempt.failed = true;
                self.changed.notify_one();
            }
        }
    }

    fn confirm(&self, id: &str, label: &str, ready: bool) {
        if let Some(attempt) = self.windows.lock().unwrap().attempt.as_mut() {
            if attempt.confirm(id, label, ready) {
                self.changed.notify_one();
            }
        }
    }

    fn readiness(&self, id: &str) -> UpdateResult<bool> {
        let windows = self.windows.lock().unwrap();
        let attempt = windows
            .attempt
            .as_ref()
            .filter(|attempt| attempt.id == id && !attempt.failed)
            .ok_or(UPDATE_PENDING_EDITS)?;
        Ok(attempt.pending.is_empty())
    }

    async fn wait(&self, id: &str, deadline: Deadline) -> UpdateResult<()> {
        timeout_at(deadline, async {
            loop {
                if Deadline::now() >= deadline {
                    return Err(UPDATE_PENDING_EDITS);
                }
                if self.readiness(id)? {
                    return Ok(());
                }
                self.changed.notified().await;
            }
        })
        .await
        .map_err(|_| UPDATE_PENDING_EDITS)?
    }
}

pub(crate) struct PinOperation<'a>(&'a UpdateState);

impl Drop for PinOperation<'_> {
    fn drop(&mut self) {
        self.0.windows.lock().unwrap().pin_operations -= 1;
    }
}

struct InstallJob(AppHandle);

impl InstallJob {
    fn acquire(app: &AppHandle) -> UpdateResult<Self> {
        app.state::<UpdateState>()
            .installing
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .map_err(|_| UPDATE_BUSY)?;
        Ok(Self(app.clone()))
    }
}

impl Drop for InstallJob {
    fn drop(&mut self) {
        self.0
            .state::<UpdateState>()
            .installing
            .store(false, Ordering::Release);
    }
}

pub(crate) fn handle_exit(app: &AppHandle) -> bool {
    let state = app.state::<UpdateState>();
    if state.exit_ready.swap(false, Ordering::AcqRel) {
        return true;
    }
    if !state.fenced() {
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            let Ok(mut barrier) = SaveBarrier::begin(&app).await else {
                return;
            };
            if barrier.wait().await.is_ok() && barrier.is_ready() {
                // Keep every editor frozen until the event loop accepts the next exit request.
                barrier.exiting = true;
                app.state::<UpdateState>()
                    .exit_ready
                    .store(true, Ordering::Release);
                app.exit(0);
            } else {
                drop(barrier);
                let _ = crate::windows::show_main_window(&app, None);
                let _ = app.emit_to("main", "fleeting://exit-blocked", ());
            }
        });
    }
    false
}

pub(crate) struct SaveBarrier {
    exiting: bool,
    app: AppHandle,
    id: String,
    participants: HashSet<String>,
    deadline: Deadline,
}

impl SaveBarrier {
    pub(crate) async fn begin(app: &AppHandle) -> UpdateResult<Self> {
        let deadline = Deadline::now() + SAVE_TIMEOUT;
        let (send, recv) = oneshot::channel();
        let handle = app.clone();
        // Snapshot and fence on the same event loop that handles native CloseRequested.
        app.run_on_main_thread(move || {
            if send.is_closed() || Deadline::now() >= deadline {
                return;
            }
            let id = Uuid::new_v4().to_string();
            let participants = participant_labels(&handle);
            let result = handle
                .state::<UpdateState>()
                .windows
                .lock()
                .unwrap()
                .begin(id.clone(), participants.clone());
            let _ = send.send(result.map(|()| Self {
                exiting: false,
                app: handle,
                id,
                participants,
                deadline,
            }));
        })
        .map_err(|_| UPDATE_PENDING_EDITS)?;
        let barrier = timeout_at(deadline, recv)
            .await
            .map_err(|_| UPDATE_PENDING_EDITS)?
            .map_err(|_| UPDATE_PENDING_EDITS)??;
        // Renderers must subscribe with their window as the target, not EventTarget::Any.
        for label in &barrier.participants {
            if Deadline::now() >= deadline {
                return Err(UPDATE_PENDING_EDITS);
            }
            barrier
                .app
                .emit_to(label.as_str(), PREPARE_EVENT, &barrier.id)
                .map_err(|_| UPDATE_PENDING_EDITS)?;
        }
        Ok(barrier)
    }

    pub(crate) async fn wait(&self) -> UpdateResult<()> {
        self.app
            .state::<UpdateState>()
            .wait(&self.id, self.deadline)
            .await
    }

    fn is_ready(&self) -> bool {
        self.participants == participant_labels(&self.app)
            && self.app.state::<UpdateState>().readiness(&self.id) == Ok(true)
    }
}

impl Drop for SaveBarrier {
    fn drop(&mut self) {
        if self.exiting {
            return;
        }
        self.app
            .state::<UpdateState>()
            .windows
            .lock()
            .unwrap()
            .attempt = None;
        let _ = self.app.emit(CANCEL_EVENT, &self.id);
    }
}

fn participant_labels(app: &AppHandle) -> HashSet<String> {
    app.webview_windows()
        .into_keys()
        .filter(|label| label == "main" || label == "quick" || label.starts_with("pin-"))
        .collect()
}

#[tauri::command]
pub(crate) fn confirm_update_ready(window: WebviewWindow, attempt_id: String, ready: bool) {
    window
        .state::<UpdateState>()
        .confirm(&attempt_id, window.label(), ready);
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn participants() -> HashSet<String> {
        ["main", "quick", "pin-example"].map(str::to_string).into()
    }

    fn begin(state: &UpdateState, id: &str) -> UpdateResult<()> {
        state
            .windows
            .lock()
            .unwrap()
            .begin(id.into(), participants())
    }

    #[test]
    fn only_complete_secure_config_enables_updates() {
        assert!(!configured(None));
        assert!(!configured(Some(&json!({}))));
        let mut config = json!({
            "pubkey": " ",
            "endpoints": ["https://github.com/example/app/releases/latest/download/latest.json"]
        });
        assert!(!configured(Some(&config)));
        config["pubkey"] = json!("test fixture, not a real key");
        assert!(configured(Some(&config)));

        for key in [
            "dangerousInsecureTransportProtocol",
            "dangerousAcceptInvalidCerts",
            "dangerousAcceptInvalidHostnames",
        ] {
            let mut insecure = config.clone();
            insecure[key] = json!(true);
            assert!(!configured(Some(&insecure)));
        }
        let mut silent = config.clone();
        silent["windows"] = json!({ "installMode": "quiet" });
        assert!(!configured(Some(&silent)));
        silent["windows"] = json!({ "installerArgs": ["/S"] });
        assert!(!configured(Some(&silent)));

        config["endpoints"] = json!(["http://example.com/latest.json"]);
        assert!(!configured(Some(&config)));
        config["endpoints"] = json!([]);
        assert!(!configured(Some(&config)));
        assert_eq!(
            serde_json::to_value(UpdateCheck {
                enabled: false,
                version: None
            })
            .unwrap(),
            json!({ "enabled": false, "version": null })
        );
    }

    #[test]
    fn progress_matches_the_ipc_contract() {
        assert_eq!(
            serde_json::to_value(UpdateProgress::Downloading {
                received: 5,
                total: None
            })
            .unwrap(),
            json!({ "phase": "downloading", "received": 5 })
        );
        assert_eq!(
            serde_json::to_value(UpdateProgress::Preparing).unwrap(),
            json!({ "phase": "preparing" })
        );
        assert_eq!(
            serde_json::to_value(UpdateProgress::Installing).unwrap(),
            json!({ "phase": "installing" })
        );
    }

    #[test]
    fn only_newer_stable_semver_is_an_update() {
        let current = Version::parse("1.2.3").unwrap();
        for rejected in ["1.2.2", "1.2.3", "1.2.3+rebuild", "2.0.0-rc.1"] {
            assert!(!is_new_stable(&current, &Version::parse(rejected).unwrap()));
        }
        assert!(is_new_stable(&current, &Version::parse("1.10.0").unwrap()));
    }

    #[test]
    fn barrier_requires_each_window_and_ignores_stale_or_foreign_replies() {
        let state = UpdateState::default();
        assert_eq!(begin(&state, "active"), Ok(()));
        state.confirm("old", "quick", true);
        state.confirm("active", "external", false);
        state.confirm("active", "main", true);
        state.confirm("active", "pin-example", true);
        assert_eq!(state.readiness("active"), Ok(false));
        state.confirm("active", "quick", true);
        assert_eq!(state.readiness("active"), Ok(true));
        state.confirm("active", "quick", false);
        state.confirm("active", "quick", true);
        assert_eq!(state.readiness("active"), Err(UPDATE_PENDING_EDITS));
    }

    #[test]
    fn barrier_times_out_if_a_window_does_not_reply() {
        tauri::async_runtime::block_on(async {
            let state = UpdateState::default();
            assert_eq!(begin(&state, "active"), Ok(()));
            state.confirm("active", "main", true);
            state.confirm("active", "pin-example", true);
            let deadline = Deadline::now() + Duration::from_millis(10);
            assert_eq!(
                state.wait("active", deadline).await,
                Err(UPDATE_PENDING_EDITS)
            );
            assert!(Deadline::now() >= deadline);
        });
    }

    #[test]
    fn barrier_wait_wakes_when_the_last_participant_confirms() {
        tauri::async_runtime::block_on(async {
            let state = std::sync::Arc::new(UpdateState::default());
            assert_eq!(begin(&state, "active"), Ok(()));
            state.confirm("active", "main", true);
            state.confirm("active", "quick", true);
            let pin_state = state.clone();
            let reply = tokio::spawn(async move {
                tokio::task::yield_now().await;
                pin_state.confirm("active", "pin-example", true);
            });
            assert_eq!(
                state
                    .wait("active", Deadline::now() + Duration::from_secs(1))
                    .await,
                Ok(())
            );
            reply.await.unwrap();
        });
    }

    #[test]
    fn in_flight_pin_operations_and_lost_participants_fail_closed() {
        let state = UpdateState::default();
        let open = state.begin_pin_operation().unwrap();
        assert_eq!(begin(&state, "blocked"), Err(UPDATE_PENDING_EDITS));
        drop(open);
        let mut missing_quick = participants();
        missing_quick.remove("quick");
        assert_eq!(
            state
                .windows
                .lock()
                .unwrap()
                .begin("blocked".into(), missing_quick),
            Err(UPDATE_PENDING_EDITS)
        );
        assert_eq!(begin(&state, "active"), Ok(()));
        assert!(state.begin_pin_operation().is_none());
        state.window_destroyed("pin-example");
        assert_eq!(state.readiness("active"), Err(UPDATE_PENDING_EDITS));
    }
}
