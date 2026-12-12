export type DraftStatus = "saving" | "saved" | "error";

export function createDraftWriter(write: (content: string) => Promise<void>, onStatus: (status: DraftStatus) => void) {
  let pending: Promise<boolean> = Promise.resolve(true);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let revision = 0;
  let persisted = 0;

  function enqueue(content: string, current: number) {
    pending = pending.then(async () => {
      if (current !== revision) return false;
      try {
        await write(content);
        persisted = current;
        if (current === revision) onStatus("saved");
        return true;
      } catch {
        if (current === revision) onStatus("error");
        return false;
      }
    });
    return pending;
  }

  function start() {
    clearTimeout(timer);
    onStatus("saving");
    return ++revision;
  }

  return {
    schedule(content: string) {
      const current = start();
      timer = setTimeout(() => void enqueue(content, current), 250);
    },
    flushPending(content: string) {
      if (persisted === revision) return Promise.resolve(true);
      return enqueue(content, start());
    },
    flush(content: string) {
      return enqueue(content, start());
    },
  };
}
