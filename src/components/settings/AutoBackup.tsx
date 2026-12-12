import { useCallback, useEffect, useState } from "react";
import { CalendarClock, FolderOpen } from "lucide-react";
import "./backupSettings.css";
import { api, isTauriRuntime } from "@/lib/tauri";
import { backupDue, backupRunner, type Schedule } from "@/lib/autoBackup";

const key = "fleeting.auto-backup";
const run = backupRunner(api.createBackup);
function load(): Schedule {
  try {
    const setting = JSON.parse(localStorage.getItem(key) || "null");
    if (setting && typeof setting.parent === "string" && Number.isFinite(setting.last)) return setting;
  } catch { /* An unreadable schedule must never trigger a write. */ }
  return { parent: "", last: 0, days: 0 };
}

// SettingsModal remains mounted in the main window when its dialog is closed.
export function AutoBackup({ t }: { t: (key: string) => string }) {
  const [schedule, setSchedule] = useState(load);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const save = useCallback((next: Schedule) => {
    localStorage.setItem(key, JSON.stringify(next));
    setSchedule(next);
    setFailed(false);
  }, []);
  const check = useCallback(async (force = false) => {
    if (!isTauriRuntime() || (!force && !backupDue(schedule, Date.now()))) return;
    setBusy(true);
    try {
      const next = await run(schedule, force);
      if (next) save(next);
    } catch { setFailed(true); }
    finally { setBusy(false); }
  }, [schedule, save]);
  useEffect(() => {
    if (!schedule.days || !schedule.parent) return;
    const initial = setTimeout(() => void check(), 15000);
    const timer = setInterval(() => void check(), 15 * 60_000);
    return () => { clearTimeout(initial); clearInterval(timer); };
  }, [schedule, check]);
  const needsFolder = schedule.days !== 0 && !schedule.parent;
  return (
    <section className="backup-schedule" aria-labelledby="backup-label">
      <div className="backup-line">
        <h3 id="backup-label"><CalendarClock size={16} />{t("backup.auto")}</h3>
        <div role="group" aria-labelledby="backup-label" className="backup-frequency">
          {[0, 1, 7].map(days => (
            <button key={days} type="button" disabled={busy} aria-pressed={schedule.days === days}
              onClick={() => {
                try { save({ ...schedule, days }); } catch { setFailed(true); }
              }}>
              {t("backup.every" + days)}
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
        <button type="button" className="backup-choose" disabled={busy} onClick={async () => {
          try {
            const parent = await api.pickDirectory(t("backup.choose"));
            if (parent && parent !== schedule.parent) save({ ...schedule, parent, last: 0 });
          } catch { setFailed(true); }
        }}>
          <FolderOpen size={14} />{t(schedule.parent ? "backup.change" : "backup.choose")}
        </button>
      </div>
      <div className="backup-line backup-foot">
        <div>
          <p>{t("backup.info")}</p>
          <p role="status" className={failed ? "backup-error" : ""}>{busy ? t("backup.busy") :
            failed ? t("backup.failed") : schedule.last > 0 ?
              t("backup.last") + " " + new Date(schedule.last).toLocaleString() : ""}</p>
        </div>
        {schedule.parent && <button type="button" disabled={busy}
          onClick={() => void check(true)}>{t("backup.now")}</button>}
      </div>
    </section>
  );
}
