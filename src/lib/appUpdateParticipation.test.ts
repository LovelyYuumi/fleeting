import { expect, it, vi } from "vitest";
import { createUpdateParticipant } from "./appUpdateParticipation";

function setup(flush = vi.fn(async () => true)) {
  const thaw = vi.fn();
  const makeInert = vi.fn(() => thaw);
  const canPrepare = vi.fn(() => true);
  const confirm = vi.fn(async (_attempt: string, _ready: boolean) => {});
  const participant = createUpdateParticipant({ canPrepare, makeInert, flush, confirm });
  return { participant, flush, canPrepare, makeInert, thaw, confirm };
}

it("freezes synchronously, ACKs only after flushing, and thaws only on matching cancellation", async () => {
  let resolve!: (ready: boolean) => void;
  const { participant, flush, makeInert, thaw, confirm } = setup(vi.fn(() => new Promise<boolean>((done) => { resolve = done; })));
  const pending = participant.prepare("start");
  expect(participant.isFrozen()).toBe(true);
  expect(makeInert).toHaveBeenCalledOnce();
  await participant.prepare("start");
  expect(flush).toHaveBeenCalledOnce();
  expect(confirm).not.toHaveBeenCalled();
  participant.cancel("different");
  expect(thaw).not.toHaveBeenCalled();
  resolve(true);
  await pending;
  expect(confirm).toHaveBeenCalledWith("start", true);
  participant.cancel("start");
  expect(participant.isFrozen()).toBe(false);
  expect(thaw).toHaveBeenCalledOnce();
});

it("cancels during flush without freezing again or sending a stale positive ACK", async () => {
  let resolve!: (ready: boolean) => void;
  const { participant, flush, thaw, confirm } = setup(vi.fn(() => new Promise<boolean>((done) => { resolve = done; })));
  const pending = participant.prepare("timeout");
  participant.cancel("timeout");
  expect(participant.isFrozen()).toBe(false);
  expect(thaw).toHaveBeenCalledOnce();
  resolve(true);
  await pending;
  expect(confirm).toHaveBeenCalledWith("timeout", false);
  await participant.prepare("timeout");
  expect(flush).toHaveBeenCalledOnce();
  expect(participant.isFrozen()).toBe(false);
});

it("does not touch an active composition or pending image insertion", async () => {
  const { participant, flush, canPrepare, makeInert, confirm } = setup();
  canPrepare.mockReturnValue(false);
  await participant.prepare("busy");
  expect(makeInert).not.toHaveBeenCalled();
  expect(flush).not.toHaveBeenCalled();
  expect(confirm).toHaveBeenCalledWith("busy", false);
  participant.cancel("busy");
  expect(participant.isFrozen()).toBe(false);
});

it("reports a thrown save error as not ready", async () => {
  const { participant, flush, confirm } = setup();
  flush.mockRejectedValue(new Error("disk"));
  await participant.prepare("failed");
  expect(confirm).toHaveBeenCalledWith("failed", false);
});

it("checks for pending work again after flushing and releases the lock if ACK IPC fails", async () => {
  const { participant, canPrepare, confirm, thaw } = setup();
  canPrepare.mockReturnValueOnce(true).mockReturnValueOnce(false);
  confirm.mockRejectedValue(new Error("IPC"));
  await participant.prepare("ipc");
  expect(confirm).toHaveBeenCalledWith("ipc", false);
  expect(participant.isFrozen()).toBe(false);
  expect(thaw).toHaveBeenCalledOnce();
});
