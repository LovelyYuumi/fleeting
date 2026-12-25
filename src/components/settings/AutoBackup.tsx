import { useCallback, useEffect, useState } from "react";
import { CalendarClock, FolderOpen } from "lucide-react";
import "./backupSettings.css";
import { api, isTauriRuntime } from "@/lib/tauri";
import { backupDue, backupRunner, type Schedule } from "@/lib/autoBackup";
import { useWorkspacePrefsStore } from "@/stores/useWorkspacePrefsStore";

const run = backupRunner(api.createBackup);

// SettingsModal remains mounted in the main window when its dialog is closed.
export function AutoBackup({ t }: { t: (key: string, vars?: Record<string, string | number>) => string }) {
  const schedule = useWorkspacePrefsStore((s) => s.autoBackup);
  const prefsLoaded = useWorkspacePrefsStore((s) => s.loaded);
  const setAutoBackup = useWorkspacePrefsStore((s) => s.setAutoBackup);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const save = useCallback(
    async (next: Schedule) => {
      await setAutoBackup(next);
      setFailed(false);
    },
    [setAutoBackup],
  );

  const check = useCallback(
    async (force = false) => {
      if (!isTauriRuntime() || !prefsLoaded || (!force && !backupDue(schedule, Date.now()))) return;
      setBusy(true);
      try {
        const next = await run(schedule, force);
        if (next) await save(next);
      } catch {
        setFailed(true);
      } finally {
        setBusy(false);
      }
    },
    [prefsLoaded, schedule, save],
  );

  useEffect(() => {
    if (!prefsLoaded || !schedule.days || !schedule.parent) return;
    const initial = setTimeout(() => void check(), 15000);
    const timer = setInterval(() => void check(), 15 * 60_000);
    return () => {
      clearTimeout(initial);
      clearInterval(timer);
    };
  }, [prefsLoaded, schedule, check]);

  const needsFolder = schedule.days !== 0 && !schedule.parent;
  return (
    <section className="backup-schedule" aria-labelledby="backup-label">
      <div className="backup-line">
        <h3 id="backup-label"><CalendarClock size={16} />{t("backup.auto")}</h3>
        <div role="group" aria-labelledby="backup-label" className="backup-frequency">
          {[0, 1, 7].map((days) => (
            <button
              key={days}
              type="button"
              disabled={busy}
              aria-pressed={schedule.days === days}
              onClick={() => void save({ ...schedule, days }).catch(() => setFailed(true))}
            >
              {t("backup.every" + days)}
            </button>
          ))}
        </div>
      </div>
      <div className="backup-line">
        <span className="text-[12.5px] font-medium text-[var(--text-primary)]">{t("backup.keep")}</span>
        <div role="group" aria-label={t("backup.keep")} className="backup-frequency">
          {[3, 5, 10, 0].map((keepCount) => (
            <button
              key={keepCount}
              type="button"
              disabled={busy}
              aria-pressed={(schedule.keepCount ?? 5) === keepCount}
              onClick={() => void save({ ...schedule, keepCount }).catch(() => setFailed(true))}
            >
              {keepCount === 0 ? t("backup.keepAll") : t("backup.keepCount", { n: keepCount })}
            </button>
          ))}
        </div>
      </div>
      <div className="backup-line">
        <div className="backup-location">
          <span>{t("backup.folder")}</span>
          <p className={needsFolder ? "backup-attention" : ""}>
            {schedule.parent || t(needsFolder ? "backup.noFolder" : "backup.unset")}
          </p>
        </div>
        <button
          type="button"
          className="backup-choose"
          disabled={busy}
          onClick={async () => {
            try {
              const parent = await api.pickDirectory(t("backup.choose"));
              if (parent && parent !== schedule.parent) {
                await save({ ...schedule, parent, last: 0 });
              }
            } catch {
              setFailed(true);
            }
          }}
        >
          <FolderOpen size={14} />{t(schedule.parent ? "backup.change" : "backup.choose")}
        </button>
      </div>
      <div className="backup-line backup-foot">
        <div>
          <p>{t("backup.info")}</p>
          <p role="status" className={failed ? "backup-error" : ""}>
            {busy
              ? t("backup.busy")
              : failed
                ? t("backup.failed")
                : schedule.last > 0
                  ? `${t("backup.last")} ${new Date(schedule.last).toLocaleString()}`
                  : ""}
          </p>
        </div>
        {schedule.parent && (
          <button type="button" disabled={busy} onClick={() => void check(true)}>
            {t("backup.now")}
          </button>
        )}
      </div>
    </section>
  );
}
