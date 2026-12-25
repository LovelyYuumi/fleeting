import { expect, it, vi } from "vitest";
import { backupDue, backupRunner } from "./autoBackup";

const day = 86_400_000;
const schedule = { days: 1, last: day, keepCount: 5, parent: "/backups" };

it("requires explicit opt-in and catches up after a missed interval", () => {
  expect(backupDue({ ...schedule, parent: "" }, day * 3)).toBe(false);
  expect(backupDue({ ...schedule, days: 0 }, day * 3)).toBe(false);
  expect(backupDue(schedule, 2 * day - 1)).toBe(false);
  expect(backupDue(schedule, 2 * day)).toBe(true);
  expect(backupDue({ ...schedule, days: 7 }, day * 7)).toBe(false);
  expect(backupDue({ ...schedule, days: 7 }, day * 12)).toBe(true);
});

it("does not overlap manual and scheduled jobs, or mark a failure as a success", async () => {
  const write = vi.fn().mockRejectedValueOnce(new Error("missing drive")).mockResolvedValue(undefined);
  const run = backupRunner(write);
  await expect(run(schedule)).rejects.toThrow("missing drive");
  expect(schedule.last).toBe(day);
  const first = run(schedule);
  expect(await run(schedule, true)).toBeUndefined();
  const saved = await first;
  expect(saved!.last).toBeGreaterThan(day);
  expect(await run(saved!)).toBeUndefined();
  expect(write).toHaveBeenCalledTimes(2);
  expect(write).toHaveBeenNthCalledWith(2, "/backups", true, 5);
});
