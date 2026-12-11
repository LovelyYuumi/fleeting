import { afterEach, expect, it, vi } from "vitest";
import {
  createAppUpdate, FIRST_UPDATE_CHECK_MS, UPDATE_CHECK_INTERVAL_MS,
  type AppUpdateCheck, type AppUpdateProgress,
} from "./appUpdate";

const release = { enabled: true, version: "0.2.0" };

afterEach(() => vi.useRealTimers());

it("silently checks after 3 seconds and every 6 hours, without installing", async () => {
  vi.useFakeTimers();
  const check = vi.fn(async () => release).mockRejectedValueOnce(new Error("offline"));
  const install = vi.fn();
  const update = createAppUpdate({ check, install });
  const stop = update.startBackgroundChecks();

  await vi.advanceTimersByTimeAsync(FIRST_UPDATE_CHECK_MS - 1);
  expect(check).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(check).toHaveBeenCalledTimes(1);
  expect(update.getSnapshot()).toMatchObject({ manualStatus: "idle", showNotice: false });
  await vi.advanceTimersByTimeAsync(UPDATE_CHECK_INTERVAL_MS);
  expect(check).toHaveBeenCalledTimes(2);
  expect(update.getSnapshot()).toMatchObject({ version: "0.2.0", showNotice: true });
  expect(install).not.toHaveBeenCalled();
  stop();
  await vi.advanceTimersByTimeAsync(UPDATE_CHECK_INTERVAL_MS);
  expect(check).toHaveBeenCalledTimes(2);
});

it("lets a manual check share the ongoing automatic check and report its failure", async () => {
  vi.useFakeTimers();
  let reject!: (reason: unknown) => void;
  const check = vi.fn(() => new Promise<AppUpdateCheck>((_, fail) => { reject = fail; }));
  const update = createAppUpdate({ check, install: vi.fn() });
  const stop = update.startBackgroundChecks();

  await vi.advanceTimersByTimeAsync(FIRST_UPDATE_CHECK_MS);
  const manual = update.checkNow();
  expect(update.checkNow()).toBe(manual);
  expect(update.getSnapshot().manualStatus).toBe("checking");
  expect(check).toHaveBeenCalledTimes(1);
  reject(new Error("offline"));
  await manual;
  expect(update.getSnapshot().manualStatus).toBe("offline");
  stop();
});

it("rechecks immediately despite a dismissal, without reviving that version's notice", async () => {
  const check = vi.fn(async () => release)
    .mockResolvedValueOnce(release)
    .mockResolvedValueOnce(release)
    .mockResolvedValueOnce({ enabled: true, version: "0.2.1" });
  const update = createAppUpdate({ check, install: vi.fn() });
  await update.checkNow();
  update.dismiss();
  await update.checkNow();
  expect(check).toHaveBeenCalledTimes(2);
  expect(update.getSnapshot()).toMatchObject({ version: "0.2.0", showNotice: false });
  await update.checkNow();
  expect(update.getSnapshot()).toMatchObject({ version: "0.2.1", showNotice: true });
});

it.each([
  { enabled: true, expected: "upToDate" },
  { enabled: false, expected: "disabled" },
])("reports $expected for a manual check without a release", async ({ enabled, expected }) => {
  const update = createAppUpdate({ check: async () => ({ enabled, version: null }), install: vi.fn() });
  await update.checkNow();
  expect(update.getSnapshot()).toMatchObject({ manualStatus: expected, showNotice: false });
});

it("deduplicates installs and rejects late progress once the barrier fails", async () => {
  let progress!: (event: AppUpdateProgress) => void;
  let reject!: (reason: unknown) => void;
  const install = vi.fn((_version: string, onProgress: typeof progress) => new Promise<void>((_, fail) => {
    progress = onProgress;
    reject = fail;
  }));
  const update = createAppUpdate({ check: async () => release, install });
  await update.checkNow();
  update.dismiss();
  const pending = update.install();
  await update.install();
  expect(install).toHaveBeenCalledExactlyOnceWith("0.2.0", expect.any(Function));
  expect(update.getSnapshot()).toMatchObject({ progress: { phase: "downloading" }, showNotice: true });
  progress({ phase: "preparing" });
  expect(update.getSnapshot().progress).toEqual({ phase: "preparing" });
  reject("UPDATE_PENDING_EDITS");
  await pending;
  progress({ phase: "installing" });
  expect(update.getSnapshot()).toMatchObject({ progress: null, installError: "pendingEdits" });
});
