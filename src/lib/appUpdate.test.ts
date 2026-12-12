import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  createAppUpdate, FIRST_UPDATE_CHECK_MS, UPDATE_CHECK_INTERVAL_MS, BACKGROUND_INTERVAL_MS,
  type AppUpdateCheck, type AppUpdateProgress,
} from "./appUpdate";

const release = { enabled: true, version: "0.2.0" };

let page: EventTarget & { hidden: boolean; hasFocus: () => boolean };
let network: { onLine: boolean };
beforeEach(() => {
  page = Object.assign(new EventTarget(), { hidden: false, hasFocus: () => true });
  network = { onLine: true };
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("document", page);
  vi.stubGlobal("navigator", network);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("starts after 3 seconds, backs off on errors and resumes the foreground cadence", async () => {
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
  expect(check).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(UPDATE_CHECK_INTERVAL_MS);
  expect(check).toHaveBeenCalledTimes(2);
  expect(update.getSnapshot()).toMatchObject({ version: "0.2.0", showNotice: true });
  await vi.advanceTimersByTimeAsync(UPDATE_CHECK_INTERVAL_MS);
  expect(check).toHaveBeenCalledTimes(3);
  expect(install).not.toHaveBeenCalled();
  stop();
  await vi.advanceTimersByTimeAsync(UPDATE_CHECK_INTERVAL_MS);
  expect(check).toHaveBeenCalledTimes(3);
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

it("uses hourly background checks, catches up on focus and coalesces rapid focus changes", async () => {
  vi.useFakeTimers();
  const check = vi.fn(async () => ({ enabled: true, version: null }));
  const update = createAppUpdate({ check, install: vi.fn() });
  const render = vi.fn();
  update.subscribe(render);
  const stop = update.startBackgroundChecks();
  await vi.advanceTimersByTimeAsync(FIRST_UPDATE_CHECK_MS);
  page.hasFocus = () => false;
  window.dispatchEvent(new Event("blur"));
  await vi.advanceTimersByTimeAsync(BACKGROUND_INTERVAL_MS - 1);
  expect(check).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(check).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(61_000);
  page.hasFocus = () => true;
  window.dispatchEvent(new Event("focus"));
  document.dispatchEvent(new Event("visibilitychange"));
  await vi.advanceTimersByTimeAsync(500);
  expect(check).toHaveBeenCalledTimes(3);
  expect(check).toHaveBeenCalledWith(true);
  for (let i = 0; i < 20; i++) {
    window.dispatchEvent(new Event("focus"));
    await vi.advanceTimersByTimeAsync(600);
  }
  expect(check).toHaveBeenCalledTimes(3);
  expect(render).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(1);
  stop();
  window.dispatchEvent(new Event("focus"));
  expect(vi.getTimerCount()).toBe(0);
});

it("pauses offline, checks on reconnect, and skips further scheduling on unsigned builds", async () => {
  vi.useFakeTimers();
  network.onLine = false;
  const check = vi.fn(async () => ({ enabled: false, version: null }));
  const update = createAppUpdate({ check, install: vi.fn() });
  const stop = update.startBackgroundChecks();
  await vi.advanceTimersByTimeAsync(BACKGROUND_INTERVAL_MS);
  expect(check).not.toHaveBeenCalled();
  network.onLine = true;
  window.dispatchEvent(new Event("online"));
  await vi.advanceTimersByTimeAsync(500);
  expect(check).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);
  await update.checkNow();
  expect(check).toHaveBeenLastCalledWith(false);
  stop();
});

it("refreshes after a hidden window returns and stops polling during installation", async () => {
  vi.useFakeTimers();
  const check = vi.fn(async () => release);
  const update = createAppUpdate({ check, install: vi.fn(async () => {}) });
  const stop = update.startBackgroundChecks();
  await vi.advanceTimersByTimeAsync(FIRST_UPDATE_CHECK_MS);
  page.hidden = true;
  document.dispatchEvent(new Event("visibilitychange"));
  await vi.advanceTimersByTimeAsync(UPDATE_CHECK_INTERVAL_MS * 2);
  expect(check).toHaveBeenCalledTimes(1);
  page.hidden = false;
  document.dispatchEvent(new Event("visibilitychange"));
  await vi.advanceTimersByTimeAsync(500);
  expect(check).toHaveBeenCalledTimes(2);
  await update.install();
  await vi.advanceTimersByTimeAsync(BACKGROUND_INTERVAL_MS);
  expect(check).toHaveBeenCalledTimes(2);
  stop();
});

it("shows a newly published version on the next tick even after dismissing an earlier one", async () => {
  vi.useFakeTimers();
  const check = vi.fn(async () => release)
    .mockResolvedValueOnce(release)
    .mockResolvedValueOnce({ enabled: true, version: "0.3.1" });
  const update = createAppUpdate({ check, install: vi.fn() });
  const stop = update.startBackgroundChecks();
  await vi.advanceTimersByTimeAsync(FIRST_UPDATE_CHECK_MS);
  update.dismiss();
  expect(update.getSnapshot().showNotice).toBe(false);
  await vi.advanceTimersByTimeAsync(UPDATE_CHECK_INTERVAL_MS);
  expect(update.getSnapshot()).toMatchObject({ version: "0.3.1", showNotice: true });
  stop();
});

it("caps failure retries at an hour, honors manual checks and clears stale offline status", async () => {
  vi.useFakeTimers();
  const check = vi.fn().mockRejectedValue(new Error("offline"));
  const update = createAppUpdate({ check, install: vi.fn() });
  const stop = update.startBackgroundChecks();
  await update.checkNow();
  expect(update.getSnapshot().manualStatus).toBe("offline");
  let count = 1;
  for (const minutes of [6, 12, 24, 48, 60, 60]) {
    await vi.advanceTimersByTimeAsync(minutes * 60_000 - 1);
    expect(check).toHaveBeenCalledTimes(count);
    await vi.advanceTimersByTimeAsync(1);
    expect(check).toHaveBeenCalledTimes(++count);
  }
  check.mockResolvedValue({ enabled: true, version: null });
  await vi.advanceTimersByTimeAsync(BACKGROUND_INTERVAL_MS);
  expect(update.getSnapshot().manualStatus).toBe("idle");
  await update.checkNow();
  expect(check).toHaveBeenLastCalledWith(false);
  stop();
});
