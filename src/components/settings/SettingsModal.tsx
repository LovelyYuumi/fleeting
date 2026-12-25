import { useCallback, useEffect, useRef, useState } from "react";
import { Archive, BookOpen, DatabaseBackup, FolderOpen, FolderSync, RotateCcw, Trash2, Upload, X } from "lucide-react";
import { AutoBackup } from "./AutoBackup";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { ThemePicker } from "@/components/appearance/ThemePicker";
import { AppUpdateSettings } from "@/components/update/AppUpdateNotice";
import type { AppUpdateController } from "@/lib/appUpdate";
import { api, isTauriRuntime } from "@/lib/tauri";
import { formatAccelerator, keyboardEventToAccelerator } from "@/lib/platform";
import { useModalDialog } from "@/lib/dialogDismiss";
import { useSettingsStore } from "@/stores/useSettingsStore";
import { translate } from "@/i18n";
import type { AppSettings, LanguageCode, OrphanAttachmentReport } from "@/types";

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

interface SettingsModalProps {
  update: AppUpdateController;
  open: boolean;
  onClose: () => void;
  onNotesImported: (count: number) => void;
  onExportSuccess: (msg: string) => void;
  onReplayOnboarding: () => Promise<void>;
}

export function SettingsModal({
  update,
  open,
  onClose,
  onNotesImported,
  onExportSuccess,
  onReplayOnboarding,
}: SettingsModalProps) {
  const { settings, appInfo, patchSettings } = useSettingsStore();
  const language = settings.language;
  const t = useCallback(
    (k: string, vars?: Record<string, string | number>) => translate(language, k, vars),
    [language]
  );

  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const [recordingField, setRecordingField] = useState<"quick" | "main" | null>(null);
  const [shortcutError, setShortcutError] = useState<string | null>(null);
  const [report, setReport] = useState<string | null>(null);
  const [systemError, setSystemError] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [themeSaveFailed, setThemeSaveFailed] = useState(false);
  const [replayingOnboarding, setReplayingOnboarding] = useState(false);
  const [replayFailed, setReplayFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [orphanReport, setOrphanReport] = useState<OrphanAttachmentReport | null>(null);
  const [gcStatus, setGcStatus] = useState<string | null>(null);
  const [gcConfirmOpen, setGcConfirmOpen] = useState(false);
  const appearanceRequest = useRef(0);

  useModalDialog(dialogRef, open, () => {
    setRecordingField(null);
    setReport(null);
    setSystemError(false);
    setShortcutError(null);
    setExportError(null);
    appearanceRequest.current += 1;
    setThemeSaveFailed(false);
    setReplayFailed(false);
    setOrphanReport(null);
    setGcStatus(null);
    setGcConfirmOpen(false);
    onClose();
  });

  // Prevent native <dialog> Esc cancel from closing Settings while recording a shortcut
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || !recordingField) return;
    const onCancel = (e: Event) => {
      e.preventDefault();
      setRecordingField(null);
    };
    dialog.addEventListener("cancel", onCancel);
    return () => dialog.removeEventListener("cancel", onCancel);
  }, [recordingField]);

  // Global shortcut recorder listener
  useEffect(() => {
    if (!recordingField) return;
    const onKeyDown = async (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape") {
        setRecordingField(null);
        return;
      }
      const acc = keyboardEventToAccelerator(e);
      if (!acc) return;
      setShortcutError(null);
      try {
        if (recordingField === "quick") {
          await patchSettings({ quickCaptureShortcut: acc });
        } else {
          await patchSettings({ mainWindowShortcut: acc });
        }
        setRecordingField(null);
      } catch {
        setShortcutError(t("settings.shortcutError"));
        setRecordingField(null);
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [recordingField, patchSettings, t]);

  const handleImportMarkdown = async () => {
    if (!isTauriRuntime() || busy) return;
    setBusy(true);
    try {
      const selected = await api.pickImportMarkdownFiles();
      if (!selected) return;
      const paths = Array.isArray(selected) ? selected : [selected];
      const res = await api.importMarkdownFiles(paths);
      setReport(t("settings.importSummary", {
        count: res.importedCount, skipped: res.skippedCount, missing: res.missingImages,
      }));
      onNotesImported(res.importedCount);
    } catch {
      setReport(t("settings.importFailed"));
    } finally {
      setBusy(false);
    }
  };

  const handleScanOrphans = async () => {
    if (busy || !isTauriRuntime()) return;
    setBusy(true);
    setGcStatus(t("gc.scanning"));
    setOrphanReport(null);
    try {
      const report = await api.scanOrphanAttachments();
      setOrphanReport(report);
      setGcStatus(
        report.count === 0
          ? t("gc.none")
          : t("gc.found", { count: report.count, size: formatBytes(report.totalBytes) }),
      );
    } catch {
      setGcStatus(t("gc.failed"));
    } finally {
      setBusy(false);
    }
  };

  const handleCleanupOrphans = async () => {
    setGcConfirmOpen(false);
    if (busy || !isTauriRuntime()) return;
    setBusy(true);
    try {
      const cleaned = await api.cleanupOrphanAttachments();
      setOrphanReport(null);
      setGcStatus(t("gc.cleaned", { count: cleaned.count, size: formatBytes(cleaned.totalBytes) }));
    } catch {
      setGcStatus(t("gc.failed"));
    } finally {
      setBusy(false);
    }
  };

  const handleBackup = async (restore: boolean) => {
    if (busy || !isTauriRuntime()) return;
    setBusy(true);
    setExportError(null);
    setReport(null);
    try {
      const source = restore ? await api.pickDirectory(t("settings.backupSource")) : null;
      if (restore && !source) return;
      const parent = await api.pickDirectory(t("settings.backupDestination"));
      if (!parent) return;
      setReport(t("settings.verifying"));
      const result = source ? await api.restoreBackupCopy(source, parent) : await api.createBackup(parent);
      setReport(t(restore ? "settings.restored" : "settings.backedUp", {
        count: result.noteCount, assets: result.attachmentCount, path: result.path,
      }));
    } catch {
      setReport(t("settings.backupError"));
    } finally {
      setBusy(false);
    }
  };

  const handleExportZip = async () => {
    if (!isTauriRuntime() || busy) return;
    setExportError(null);
    setBusy(true);
    try {
      const dest = await api.pickSaveZipPath();
      if (!dest) return;
      const res = await api.exportAllMarkdownZip(dest);
      onExportSuccess(
        t("settings.exportSuccess", {
          count: res.noteCount,
          assets: res.attachmentCount,
        })
      );
    } catch (error) {
      const reason = String(error);
      const message = t("settings.exportFailed", { reason });
      setExportError(message === "settings.exportFailed" ? reason : message);
    } finally {
      setBusy(false);
    }
  };

  const handleAppearanceChange = async (
    partial: Partial<Pick<AppSettings, "theme" | "themeMotion">>
  ) => {
    const request = ++appearanceRequest.current;
    setThemeSaveFailed(false);
    try {
      await patchSettings(partial);
    } catch {
      if (request === appearanceRequest.current) setThemeSaveFailed(true);
    }
  };

  const handleReplayOnboarding = async () => {
    if (replayingOnboarding) return;
    setReplayFailed(false);
    setReplayingOnboarding(true);
    try {
      await onReplayOnboarding();
    } catch {
      if (dialogRef.current?.open) setReplayFailed(true);
    } finally {
      setReplayingOnboarding(false);
    }
  };

  const langs: { value: LanguageCode; label: string }[] = [
    { value: "zh-CN", label: "简体中文" },
    { value: "en-US", label: "English" },
  ];

  return (
    <dialog
      ref={dialogRef}
      {...({ closedby: "any" } as Record<string, string>)}
      aria-labelledby="settings-dialog-title"
      className="w-[540px] overflow-hidden"
    >
      <div className="flex max-h-[82vh] flex-col">
        {/* Header */}
        <div
          className="flex items-center justify-between border-b px-5 py-3.5"
          style={{ borderColor: "var(--border-subtle)" }}
        >
          <h1
            id="settings-dialog-title"
            className="text-[15px] font-semibold"
            style={{ color: "var(--text-primary)" }}
          >
            {t("settings.title")}
          </h1>
          <button
            type="button"
            aria-label={t("common.close")} data-shortcut="Esc"
            onClick={() => dialogRef.current?.close()}
            className="flex h-7 w-7 items-center justify-center rounded-lg hover:bg-[var(--bg-hover)]"
            style={{ color: "var(--text-secondary)" }}
          >
            <X size={15} />
          </button>
        </div>

        {/* Body */}
        <div className="fleeting-scroll flex-1 space-y-6 overflow-y-auto px-5 py-4 text-[13px]">
          {/* Appearance */}
          <Section title={t("settings.appearance")}>
            <ThemePicker
              theme={settings.theme}
              motion={settings.themeMotion}
              onChange={(theme) => void handleAppearanceChange({ theme })}
              onMotionChange={(themeMotion) => void handleAppearanceChange({ themeMotion })}
              t={t}
            />
            {themeSaveFailed && (
              <p role="alert" className="text-[12px] text-[var(--danger)]">
                {t("settings.themeSaveFailed")}
              </p>
            )}

            <SettingRow label={t("settings.language")}>
              <div
                className="inline-flex rounded-lg p-0.5"
                style={{ background: "var(--bg-sidebar)" }}
              >
                {langs.map((opt) => {
                  const active = settings.language === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => void patchSettings({ language: opt.value })}
                      className="rounded-md px-2.5 py-1 text-[12px] font-medium transition-colors"
                      style={{
                        background: active ? "var(--bg-elevated)" : "transparent",
                        color: active ? "var(--text-primary)" : "var(--text-secondary)",
                        boxShadow: active ? "var(--shadow-card)" : "none",
                      }}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </SettingRow>

            <SettingRow label={t("settings.fontSize")}>
              <div className="flex items-center gap-1.5">
                {[14, 15, 16, 17].map((sz) => {
                  const active = settings.fontSize === sz;
                  return (
                    <button
                      key={sz}
                      type="button"
                      onClick={() => void patchSettings({ fontSize: sz })}
                      className="h-7 w-9 rounded-md border text-[12px] font-medium transition-colors"
                      style={{
                        background: active ? "var(--accent-soft)" : "transparent",
                        borderColor: active ? "var(--accent)" : "var(--border-subtle)",
                        color: active ? "var(--accent)" : "var(--text-secondary)",
                      }}
                    >
                      {sz}
                    </button>
                  );
                })}
              </div>
            </SettingRow>
          </Section>

          {/* Global Shortcuts */}
          <Section title={t("settings.shortcuts")}>
            <SettingRow label={t("settings.quickShortcut")}>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setRecordingField("quick")}
                  className="min-w-[132px] rounded-lg border px-3 py-1.5 text-center text-[12px] font-medium transition-colors"
                  style={{
                    background:
                      recordingField === "quick" ? "var(--accent-soft)" : "var(--bg-sidebar)",
                    borderColor:
                      recordingField === "quick" ? "var(--accent)" : "var(--border-subtle)",
                    color:
                      recordingField === "quick" ? "var(--accent)" : "var(--text-primary)",
                  }}
                >
                  {recordingField === "quick"
                    ? t("settings.recording")
                    : formatAccelerator(settings.quickCaptureShortcut) ||
                      t("settings.clickToRecord")}
                </button>
                <button
                  type="button"
                  aria-label={t("settings.resetDefault") + " · " + formatAccelerator("Control+Alt+N")}
                  onClick={() => void patchSettings({ quickCaptureShortcut: "Control+Alt+N" }).catch(() => setShortcutError(t("settings.shortcutError")))}
                  className="flex h-7 w-7 items-center justify-center rounded-md hover:bg-[var(--bg-hover)]"
                  style={{ color: "var(--text-muted)" }}
                >
                  <RotateCcw size={13} />
                </button>
              </div>
            </SettingRow>

            <SettingRow label={t("settings.mainShortcut")}>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setRecordingField("main")}
                  className="min-w-[132px] rounded-lg border px-3 py-1.5 text-center text-[12px] font-medium transition-colors"
                  style={{
                    background:
                      recordingField === "main" ? "var(--accent-soft)" : "var(--bg-sidebar)",
                    borderColor:
                      recordingField === "main" ? "var(--accent)" : "var(--border-subtle)",
                    color:
                      recordingField === "main" ? "var(--accent)" : "var(--text-primary)",
                  }}
                >
                  {recordingField === "main"
                    ? t("settings.recording")
                    : formatAccelerator(settings.mainWindowShortcut) ||
                      t("settings.clickToRecord")}
                </button>
                <button
                  type="button"
                  aria-label={t("settings.resetDefault") + " · " + formatAccelerator("Control+Alt+M")}
                  onClick={() => void patchSettings({ mainWindowShortcut: "Control+Alt+M" }).catch(() => setShortcutError(t("settings.shortcutError")))}
                  className="flex h-7 w-7 items-center justify-center rounded-md hover:bg-[var(--bg-hover)]"
                  style={{ color: "var(--text-muted)" }}
                >
                  <RotateCcw size={13} />
                </button>
              </div>
            </SettingRow>

            {shortcutError && (
              <p className="text-[12px]" style={{ color: "var(--danger)" }}>
                {shortcutError}
              </p>
            )}
          </Section>

          {/* System */}
          <Section title={t("settings.system")}>
            <SettingRow label={t("settings.autostart")}>
              <label className="inline-flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  aria-label={t("settings.autostart")}
                  checked={settings.autostart}
                  onChange={(e) => {
                    setSystemError(false);
                    void patchSettings({ autostart: e.target.checked }).catch(() => setSystemError(true));
                  }}
                  className="h-4 w-4 accent-[var(--accent)] cursor-pointer"
                />
              </label>
            </SettingRow>
            <button
              type="button"
              aria-disabled={replayingOnboarding}
              onClick={() => void handleReplayOnboarding()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] px-2.5 py-1.5 text-[12px] font-medium hover:bg-[var(--bg-hover)] aria-disabled:opacity-50"
            >
              <BookOpen size={13} aria-hidden="true" />
              {t("settings.replayOnboarding")}
            </button>
            {systemError && <p role="alert">{t("settings.systemError")}</p>}
            {replayFailed && (
              <p role="alert" className="text-[12px] text-[var(--danger)]">
                {t("settings.replayOnboardingFailed")}
              </p>
            )}
          </Section>

          <Section title={t("update.title")}>
            <AppUpdateSettings update={update} t={t} />
          </Section>

          {/* Data import/export */}
          <Section title={t("settings.data")}>
            {appInfo && (
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[12px]" style={{ color: "var(--text-secondary)" }}>
                    {t("settings.dataDir")}
                  </div>
                  <div
                    className="truncate text-[11px] mt-0.5"
                    style={{ color: "var(--text-muted)", fontFamily: "var(--font-mono)" }}
                  >
                    {appInfo.dataDir}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => isTauriRuntime() && void api.openDataFolder()}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[12px] font-medium hover:bg-[var(--bg-hover)]"
                  style={{
                    borderColor: "var(--border-strong)",
                    color: "var(--text-primary)",
                  }}
                >
                  <FolderOpen size={13} />
                  {t("settings.openFolder")}
                </button>
              </div>
            )}

            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                disabled={busy}
                onClick={handleImportMarkdown}
                className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-[12.5px] font-medium transition-colors hover:bg-[var(--bg-hover)]"
                style={{
                  borderColor: "var(--border-strong)",
                  color: "var(--text-primary)",
                }}
              >
                <Upload size={14} />
                {t("settings.importMd")}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleExportZip}
                className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-[12.5px] font-medium text-[var(--on-accent)] transition-colors"
                style={{ background: "var(--accent)" }}
              >
                <Archive size={14} />
                {t("settings.exportZip")}
              </button>
            </div>
            <p className="mt-2 text-xs text-[var(--text-secondary)]">{t("settings.archiveScope")}</p>
          </Section>

          <Section title={t("settings.backup")}>
            <p className="text-xs leading-relaxed text-[var(--text-secondary)]">{t("settings.backupScope")}</p>
            <div className="backup-actions">
              <button type="button" disabled={busy} onClick={() => void handleBackup(false)}>
                <DatabaseBackup size={15} />{t("settings.createBackup")}
              </button>
              <button type="button" disabled={busy} onClick={() => void handleBackup(true)}>
                <FolderSync size={15} />{t("settings.restoreCopy")}
              </button>
            </div>
            <AutoBackup t={t} />
            <div className="backup-schedule">
              <div className="backup-line">
                <div className="backup-location">
                  <span className="font-medium text-[var(--text-primary)]">{t("gc.title")}</span>
                  <p>{t("gc.desc")}</p>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    className="backup-choose"
                    disabled={busy}
                    onClick={() => void handleScanOrphans()}
                  >
                    {t("gc.scan")}
                  </button>
                  {orphanReport && orphanReport.count > 0 && (
                    <button
                      type="button"
                      className="backup-choose"
                      style={{ color: "var(--danger)", borderColor: "var(--danger)" }}
                      disabled={busy}
                      onClick={() => setGcConfirmOpen(true)}
                    >
                      <Trash2 size={13} />
                      {t("gc.clean")}
                    </button>
                  )}
                </div>
              </div>
              {gcStatus && (
                <div className="backup-line backup-foot">
                  <p role="status">{gcStatus}</p>
                </div>
              )}
            </div>
            {report && <p role="status" className="select-text break-all text-[13px]">{report}</p>}
            {exportError && (
              <p role="alert" className="break-words text-[12px]" style={{ color: "var(--danger)" }}>
                {exportError}
              </p>
            )}
          </Section>

          {appInfo && (
            <div className="pt-1 text-center text-[11px]" style={{ color: "var(--text-muted)" }}>
              Fleeting v{appInfo.version} · MIT Open Source
            </div>
          )}
        </div>
      </div>
      <ConfirmDialog
        open={gcConfirmOpen}
        destructive
        title={t("gc.confirmTitle")}
        message={
          orphanReport
            ? t("gc.confirmMessage", { count: orphanReport.count, size: formatBytes(orphanReport.totalBytes) })
            : ""
        }
        confirmLabel={t("gc.clean")}
        cancelLabel={t("common.cancel")}
        onConfirm={() => void handleCleanupOrphans()}
        onCancel={() => setGcConfirmOpen(false)}
      />
    </dialog>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3">
      <h2
        className="text-[11.5px] font-semibold tracking-wider uppercase"
        style={{ color: "var(--text-muted)" }}
      >
        {title}
      </h2>
      <div className="space-y-3">{children}</div>
    </section>
  );
}

function SettingRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <span style={{ color: "var(--text-primary)" }}>{label}</span>
      {children}
    </div>
  );
}
