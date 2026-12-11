export function createUpdateParticipant({ canPrepare, makeInert, flush, confirm }: {
  canPrepare: () => boolean;
  makeInert: () => () => void;
  flush: () => Promise<boolean>;
  confirm: (attemptId: string, ready: boolean) => Promise<void>;
}) {
  let active: { id: string; thaw?: () => void } | null = null;
  const cancelled = new Set<string>();

  function reset() {
    const previous = active;
    active = null;
    previous?.thaw?.();
  }

  return {
    isFrozen: () => active !== null,
    async prepare(attemptId: string) {
      if (active?.id === attemptId) return;
      if (cancelled.has(attemptId)) {
        await confirm(attemptId, false).catch(() => {});
        return;
      }
      reset();
      const attempt: NonNullable<typeof active> = { id: attemptId };
      active = attempt;
      let ready = false;
      try {
        // Do not blur an active IME or interfere with media already being inserted.
        // Capture guards still block new interaction until Rust cancels the attempt.
        if (canPrepare()) {
          attempt.thaw = makeInert();
          ready = await flush() && active === attempt && canPrepare();
        }
      } catch {
        ready = false;
      }
      try {
        await confirm(attemptId, ready && active === attempt);
      } catch {
        if (active === attempt) reset();
      }
    },
    cancel(attemptId: string) {
      cancelled.add(attemptId);
      if (active?.id === attemptId) reset();
    },
    reset,
  };
}