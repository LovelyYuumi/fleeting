import { useSyncExternalStore } from "react";
import { Download, X } from "lucide-react";
import type { AppUpdateController, AppUpdateState } from "@/lib/appUpdate";

type Translate = (key: string, vars?: Record<string, string | number>) => string;
type UpdateProps = { update: AppUpdateController; t: Translate };

export function AppUpdateNotice({ update, t }: UpdateProps) {
  const state = useSyncExternalStore(update.subscribe, update.getSnapshot);
  if (!state.showNotice || !state.version) return null;
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-[var(--border-subtle)] bg-[var(--accent-soft)] px-4 py-1.5 text-[12px] text-[var(--text-primary)]">
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
        <Download size={14} className="shrink-0 text-[var(--accent)]" aria-hidden="true" />
        <span className="font-semibold" role="status">{t("update.available", { version: state.version })}</span>
        <UpdateFeedback state={state} t={t} />
      </div>
      {!state.progress && (
        <div className="flex items-center gap-1">
          <InstallButton update={update} t={t} />
          <button
            type="button"
            aria-label={t("update.dismiss")}
            title={t("update.dismiss")}
            onClick={update.dismiss}
            className="flex h-7 w-7 items-center justify-center rounded-md text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
          >
            <X size={14} aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  );
}

const checkMessage = {
  checking: "update.checking",
  upToDate: "update.upToDate",
  disabled: "update.disabled",
  offline: "update.offline",
} as const;

export function AppUpdateSettings({ update, t }: UpdateProps) {
  const state = useSyncExternalStore(update.subscribe, update.getSnapshot);
  const checkStatus = state.manualStatus === "idle" ? "" : t(checkMessage[state.manualStatus]);
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <button
          type="button"
          onClick={() => void update.checkNow()}
          disabled={state.manualStatus === "checking" || state.progress !== null}
          className="rounded-lg border border-[var(--border-strong)] px-2.5 py-1.5 text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-50"
        >
          {t("update.check")}
        </button>
        <span role="status" className="text-[12px] text-[var(--text-secondary)]">{checkStatus}</span>
      </div>
      {state.version && (
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[12px]">
          <span role="status" className="font-semibold">{t("update.available", { version: state.version })}</span>
          {!state.progress && <InstallButton update={update} t={t} />}
        </div>
      )}
      <UpdateFeedback state={state} t={t} />
    </div>
  );
}

function InstallButton({ update, t }: UpdateProps) {
  return (
    <button
      type="button"
      onClick={() => void update.install()}
      className="rounded-md bg-[var(--bg-elevated)] px-2.5 py-1.5 text-[12px] font-semibold text-[var(--text-primary)] ring-1 ring-inset ring-[var(--border-strong)] hover:bg-[var(--bg-sidebar)]"
    >
      {t("update.installAndRestart")}
    </button>
  );
}

const installErrorMessage = {
  failed: "update.installFailed",
  busy: "update.installBusy",
  changed: "update.installChanged",
  pendingEdits: "update.pendingEdits",
  disabled: "update.disabled",
} as const;

function UpdateFeedback({ state: { progress, installError }, t }: { state: AppUpdateState; t: Translate }) {
  if (installError) {
    return <span role="alert" className="text-[12px] text-[var(--danger)]">{t(installErrorMessage[installError])}</span>;
  }
  if (!progress) return null;
  const { phase, received, total } = progress;
  const percent = phase === "downloading" && received !== undefined && total && total > 0
    ? Math.max(0, Math.min(100, Math.floor(100 * received / total)))
    : null;
  const message = percent === null ? t(`update.${phase}`) : t("update.downloadingPercent", { percent });
  return (
    <span className="inline-flex items-center gap-2 text-[12px] text-[var(--text-secondary)]">
      <span aria-live={percent === null ? "polite" : "off"}>{message}</span>
      {percent !== null && (
        <progress max={100} value={percent} aria-label={t("update.downloading")} className="h-1.5 w-16 accent-[var(--accent)]" />
      )}
    </span>
  );
}
