import { afterEach, expect, it, vi } from "vitest";
import { createDraftWriter } from "./quickDraft";

afterEach(() => vi.useRealTimers());

it("does not save a queued pre-clear draft after clearing", async () => {
  vi.useFakeTimers();
  const write = vi.fn(async (_content: string) => {});
  const writer = createDraftWriter(write, () => {});
  writer.schedule("old");
  await writer.flush("");
  await vi.advanceTimersByTimeAsync(300);
  expect(write.mock.calls).toEqual([[""]]);
});

it("waits for an in-flight save before clearing and ignores the obsolete status", async () => {
  vi.useFakeTimers();
  let release!: () => void;
  const write = vi.fn((content: string) => content === "old"
    ? new Promise<void>((resolve) => { release = resolve; })
    : Promise.resolve());
  const status = vi.fn();
  const writer = createDraftWriter(write, status);
  writer.schedule("old");
  await vi.advanceTimersByTimeAsync(250);
  const cleared = writer.flush("");
  expect(write.mock.calls).toEqual([["old"]]);
  release();
  expect(await cleared).toBe(true);
  expect(write.mock.calls).toEqual([["old"], [""]]);
  expect(status.mock.calls.map(([state]) => state)).toEqual(["saving", "saving", "saved"]);
});

it("reports failed writes and lets the next flush retry", async () => {
  const write = vi.fn(async (_content: string) => {}).mockRejectedValueOnce(new Error("disk"));
  const status = vi.fn();
  const writer = createDraftWriter(write, status);
  expect(await writer.flush("draft")).toBe(false);
  expect(status).toHaveBeenLastCalledWith("error");
  expect(await writer.flush("draft")).toBe(true);
  expect(status).toHaveBeenLastCalledWith("saved");
});

it("hides an untouched or already persisted draft without overwriting storage", async () => {
  vi.useFakeTimers();
  const write = vi.fn(async (_text: string) => {});
  const writer = createDraftWriter(write, () => {});
  expect(await writer.flushPending("")).toBe(true);
  expect(write).not.toHaveBeenCalled();
  writer.schedule("original");
  await vi.advanceTimersByTimeAsync(300);
  expect(await writer.flushPending("original")).toBe(true);
  expect(write.mock.calls).toEqual([["original"]]);
});

it("flushes immediately on dismissal and keeps failed drafts retryable", async () => {
  vi.useFakeTimers();
  const write = vi.fn(async (_text: string) => {}).mockRejectedValueOnce(new Error("full"));
  const writer = createDraftWriter(write, () => {});
  writer.schedule("before");
  writer.schedule("latest");
  expect(await writer.flushPending("latest")).toBe(false);
  expect(await writer.flushPending("latest")).toBe(true);
  await vi.advanceTimersByTimeAsync(500);
  expect(write.mock.calls).toEqual([["latest"], ["latest"]]);
});
