export interface AppUpdateCheck {
  enabled: boolean;
  version: string | null;
}

export interface AppUpdateProgress {
  phase: "downloading" | "preparing" | "installing";
  received?: number;
  total?: number;
}

export interface AppUpdateState {
  version: string | null;
  showNotice: boolean;
  manualStatus: "idle" | "checking" | "upToDate" | "disabled" | "offline";
  progress: AppUpdateProgress | null;
  installError: "failed" | "busy" | "changed" | "pendingEdits" | "disabled" | null;
}

export const FIRST_UPDATE_CHECK_MS = 3_000;
const MINUTE = 60_000;
export const UPDATE_CHECK_INTERVAL_MS = 3 * MINUTE;
export const BACKGROUND_INTERVAL_MS = 60 * MINUTE;
const RESUME_DELAY_MS = 500;

export function createAppUpdate({ check, install }: {
  check: (background: boolean) => Promise<AppUpdateCheck>;
  install: (version: string, onProgress: (progress: AppUpdateProgress) => void) => Promise<void>;
}) {
  let state: AppUpdateState = {
    version: null, showNotice: false, manualStatus: "idle", progress: null, installError: null,
  };
  const listeners = new Set<() => void>();
  const dismissed = new Set<string>();
  let inFlight: Promise<void> | null = null;
  let manual = false;
  let lastAttempt: number | null = null;
  let enabled = true;
  let failures = 0;
  let schedule: (() => void) | undefined;

  function publish(patch: Partial<AppUpdateState>) {
    if ((Object.keys(patch) as (keyof AppUpdateState)[]).every(key => patch[key] === state[key])) return;
    state = { ...state, ...patch };
    for (const listener of listeners) listener();
  }

  function checkForUpdate(userInitiated = false) {
    if (state.progress) return Promise.resolve();
    if (userInitiated) {
      manual = true;
      publish({ manualStatus: "checking" });
    }
    if (inFlight) return inFlight;
    lastAttempt = Date.now();
    inFlight = Promise.resolve().then(() => check(!userInitiated)).then(result => {
      enabled = result.enabled;
      failures = 0;
      const { version } = result;
      // Keep the selected version stable if the user started installing during a check.
      if (state.progress) return;
      const available = enabled ? version : null;
      publish({
        version: available,
        showNotice: available !== null && !dismissed.has(available),
        installError: available === state.version ? state.installError : null,
        manualStatus: available ? "idle"
          : manual ? (enabled ? "upToDate" : "disabled")
          : state.manualStatus === "offline" ? "idle" : state.manualStatus,
      });
    }, () => {
      failures = Math.min(failures + 1, 5);
      if (manual) publish({ manualStatus: "offline" });
    }).finally(() => {
      inFlight = null;
      manual = false;
      if (state.manualStatus === "checking") publish({ manualStatus: "idle" });
      schedule?.();
    });
    return inFlight;
  }

  return {
    getSnapshot: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    startBackgroundChecks() {
      const started = Date.now();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const foreground = () => !document.hidden && document.hasFocus();
      function plan(resume = false) {
        clearTimeout(timer);
        if (!enabled || state.progress || inFlight || navigator.onLine === false) return;
        const now = Date.now();
        const active = foreground();
        const elapsed = now - (lastAttempt ?? started);
        // A single timer per main window. Switching apps repeatedly must not start a request storm.
        const retry = Math.min(BACKGROUND_INTERVAL_MS, UPDATE_CHECK_INTERVAL_MS * 2 ** failures);
        const period = active ? retry : BACKGROUND_INTERVAL_MS;
        const due = lastAttempt === null ? FIRST_UPDATE_CHECK_MS
          : resume && active && !failures && elapsed >= MINUTE ? 0 : period;
        const delay = Math.max(RESUME_DELAY_MS, due - Math.max(0, elapsed));
        timer = setTimeout(() => {
          if (navigator.onLine !== false) void checkForUpdate();
        }, delay);
      }
      const resume = () => plan(true);
      const online = () => { failures = 0; plan(true); };
      const pause = () => plan();
      schedule = plan;
      window.addEventListener("focus", resume);
      window.addEventListener("blur", pause);
      window.addEventListener("online", online);
      window.addEventListener("offline", pause);
      document.addEventListener("visibilitychange", resume);
      plan();
      return () => {
        schedule = undefined;
        clearTimeout(timer);
        window.removeEventListener("focus", resume);
        window.removeEventListener("blur", pause);
        window.removeEventListener("online", online);
        window.removeEventListener("offline", pause);
        document.removeEventListener("visibilitychange", resume);
      };
    },
    checkNow: () => checkForUpdate(true),
    dismiss() {
      if (!state.version || state.progress) return;
      dismissed.add(state.version);
      publish({ showNotice: false });
    },
    async install() {
      const { version } = state;
      if (!version || state.progress) return;
      // The install command owns the download, renderer barrier, and app restart.
      let acceptingProgress = true;
      publish({ showNotice: true, progress: { phase: "downloading" }, manualStatus: "idle", installError: null });
      schedule?.();
      try {
        await install(version, (progress) => {
          if (acceptingProgress) publish({ progress });
        });
        publish({ progress: { phase: "installing" } });
      } catch (error) {
        const installError = error === "UPDATE_PENDING_EDITS" ? "pendingEdits"
          : error === "UPDATE_CHANGED" ? "changed"
          : error === "UPDATE_BUSY" ? "busy"
          : error === "UPDATE_DISABLED" ? "disabled"
          : "failed";
        publish({ progress: null, installError });
      } finally {
        acceptingProgress = false;
        schedule?.();
      }
    },
  };
}

export type AppUpdateController = ReturnType<typeof createAppUpdate>;