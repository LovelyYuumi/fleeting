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
export const UPDATE_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1_000;

export function createAppUpdate({ check, install }: {
  check: () => Promise<AppUpdateCheck>;
  install: (version: string, onProgress: (progress: AppUpdateProgress) => void) => Promise<void>;
}) {
  let state: AppUpdateState = {
    version: null, showNotice: false, manualStatus: "idle", progress: null, installError: null,
  };
  const listeners = new Set<() => void>();
  const dismissed = new Set<string>();
  let inFlight: Promise<void> | null = null;
  let manual = false;

  function publish(patch: Partial<AppUpdateState>) {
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
    inFlight = Promise.resolve().then(check).then(({ enabled, version }) => {
      // Keep the selected version stable if the user started installing during a check.
      if (state.progress) return;
      const available = enabled ? version : null;
      publish({
        version: available,
        showNotice: available !== null && !dismissed.has(available),
        installError: available === state.version ? state.installError : null,
        manualStatus: available ? "idle" : manual ? (enabled ? "upToDate" : "disabled") : state.manualStatus,
      });
    }, () => {
      if (manual) publish({ manualStatus: "offline" });
    }).finally(() => {
      inFlight = null;
      manual = false;
      if (state.manualStatus === "checking") publish({ manualStatus: "idle" });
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
      let interval: ReturnType<typeof setInterval> | undefined;
      const timer = setTimeout(() => {
        void checkForUpdate();
        interval = setInterval(() => void checkForUpdate(), UPDATE_CHECK_INTERVAL_MS);
      }, FIRST_UPDATE_CHECK_MS);
      return () => {
        clearTimeout(timer);
        clearInterval(interval);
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
      }
    },
  };
}

export type AppUpdateController = ReturnType<typeof createAppUpdate>;