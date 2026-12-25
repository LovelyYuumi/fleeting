export type Schedule = { parent: string; days: number; keepCount: number; last: number };

export function backupDue(schedule: Schedule, now: number) {
  return !!schedule.parent && (schedule.days === 1 || schedule.days === 7) &&
    now - schedule.last >= schedule.days * 86_400_000;
}

export function backupRunner(
  write: (parent: string, automatic: boolean, keepCount: number) => Promise<unknown>,
) {
  let busy = false;
  return async (schedule: Schedule, force = false) => {
    if (busy || !schedule.parent || (!force && !backupDue(schedule, Date.now()))) return;
    busy = true;
    try {
      await write(schedule.parent, !force, schedule.keepCount ?? 5);
      return { ...schedule, last: Date.now() };
    } finally {
      busy = false;
    }
  };
}
