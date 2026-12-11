import type { Note } from "@/types";

export const NOTE_EDIT_CONFLICT = "NOTE_EDIT_CONFLICT";

export function errorReason(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function isMissingNote(error: unknown, id: string): boolean {
  return errorReason(error) === `Not found: Note ${id}`;
}

export async function readNoteOrMissing(read: (id: string) => Promise<Note>, id: string) {
  try {
    return await read(id);
  } catch (error) {
    if (isMissingNote(error, id)) return null;
    throw error;
  }
}

interface NoteSaveSnapshot {
  note: Note | null;
  editorContentMd: string;
  draft: string | null;
  phase: "saved" | "saving" | "error" | "conflict";
  operation: "copy" | "discard" | "restore" | null;
  reason: string | null;
  copySaved: boolean;
  editorVersion: number;
}

interface NoteSaveOptions {
  update: (id: string, md: string, hash: string) => Promise<Note>;
  create: (md: string) => Promise<Note>;
  read: (id: string) => Promise<Note>;
  onWrite?: () => void;
  debounceMs?: number;
}

export function createNoteSave({ update, create, read, onWrite, debounceMs = 320 }: NoteSaveOptions) {
  let state: NoteSaveSnapshot = {
    note: null, editorContentMd: "", draft: null, phase: "saved", operation: null,
    reason: null, copySaved: false, editorVersion: 0,
  };
  let generation = 0;
  let reloadId = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let writing: Promise<boolean> | null = null;
  let copy: Note | null = null;
  const listeners = new Set<() => void>();

  function publish(next: Partial<NoteSaveSnapshot>) {
    generation++;
    state = { ...state, ...next };
    listeners.forEach((listener) => listener());
  }

  function clearTimer() {
    clearTimeout(timer);
    timer = undefined;
  }

  function cleanCheckpoint() {
    return state.draft === null && state.operation === null && writing === null ? generation : null;
  }

  function replace(note: Note | null, checkpoint: number | null): boolean {
    if (checkpoint === null || cleanCheckpoint() !== checkpoint) return false;
    const previous = state.note;
    if (previous === note || (previous && note && previous.id === note.id &&
      previous.syncVersion === note.syncVersion && previous.contentHash === note.contentHash &&
      previous.deletedAt === note.deletedAt && previous.isPinned === note.isPinned)) return true;
    const reloadEditor = previous?.id !== note?.id || previous?.contentHash !== note?.contentHash;
    publish({
      note,
      // Only actual reloads feed content back into Tiptap; edits already live there.
      editorContentMd: reloadEditor ? (note?.contentMd ?? "") : state.editorContentMd,
      editorVersion: state.editorVersion + Number(reloadEditor),
    });
    return true;
  }

  async function reload(id: string) {
    const request = ++reloadId;
    const checkpoint = cleanCheckpoint();
    if (checkpoint === null) return false;
    const isCurrent = () => request === reloadId && cleanCheckpoint() === checkpoint;
    try {
      const note = await readNoteOrMissing(read, id);
      return isCurrent() && replace(note, checkpoint);
    } catch (error) {
      if (isCurrent()) throw error;
      return false;
    }
  }

  function flush(): Promise<boolean> {
    clearTimer();
    if (state.phase === "conflict" || state.operation !== null) return Promise.resolve(false);
    if (writing) return writing;
    if (state.draft === null) return Promise.resolve(true);

    let wrote = false;
    writing = Promise.resolve().then(async () => {
      while (state.draft !== null && state.note) {
        clearTimer();
        const { note, draft } = state;
        publish({ phase: "saving", reason: null });
        try {
          const saved = await update(note.id, draft, note.contentHash);
          const exact = state.draft === draft;
          publish({ note: saved, draft: exact ? null : state.draft, phase: exact ? "saved" : "saving" });
          wrote = true;
        } catch (error) {
          clearTimer();
          const reason = errorReason(error);
          publish(reason === NOTE_EDIT_CONFLICT ? { phase: "conflict" } : { phase: "error", reason });
          return false;
        }
      }
      return state.draft === null;
    }).finally(() => {
      writing = null;
      if (state.draft !== null && state.phase === "saving") scheduleSave();
      if (wrote) onWrite?.();
    });
    return writing;
  }

  function scheduleSave() {
    clearTimer();
    timer = setTimeout(() => void flush(), debounceMs);
  }

  function edit(editorVersion: number, draft: string) {
    if (!state.note || state.note.deletedAt !== null || editorVersion !== state.editorVersion) return;
    const conflicted = state.phase === "conflict";
    publish({
      draft,
      phase: conflicted ? "conflict" : "saving",
      reason: conflicted ? state.reason : null,
      copySaved: copy?.contentMd === draft,
    });
    clearTimer();
    if (!conflicted && !writing && !state.operation) scheduleSave();
  }

  async function saveAsCopy() {
    if (state.phase !== "conflict" || state.operation || state.draft === null || state.copySaved) return;
    const draft = state.draft;
    publish({ operation: "copy", reason: null });
    try {
      // Reuse the copy if the user typed more while creating it.
      copy = copy ? await update(copy.id, draft, copy.contentHash) : await create(draft);
      publish({ operation: null, copySaved: state.draft === draft });
      onWrite?.();
    } catch (error) {
      publish({ operation: null, reason: errorReason(error) });
    }
  }

  async function discardAndReload() {
    if (state.phase !== "conflict" || state.operation || !state.note) return;
    const id = state.note.id;
    publish({ operation: "discard", reason: null });
    const checkpoint = generation;
    try {
      const note = await readNoteOrMissing(read, id);
      if (generation !== checkpoint) {
        // Confirmation covered the draft at the time of the click, not subsequent edits.
        publish({ operation: null });
        return;
      }
      copy = null;
      publish({
        note, editorContentMd: note?.contentMd ?? "", draft: null, phase: "saved", operation: null, copySaved: false,
        editorVersion: state.editorVersion + 1,
      });
    } catch (error) {
      publish({ operation: null, reason: errorReason(error) });
    }
  }

  async function restore(id: string, operation: (hash: string) => Promise<Note>) {
    const editorVersion = state.editorVersion;
    const checkpoint = cleanCheckpoint();
    if (!(await flush()) || cleanCheckpoint() === null || editorVersion !== state.editorVersion ||
      state.note?.id !== id || state.note.deletedAt !== null ||
      (checkpoint !== null && checkpoint !== cleanCheckpoint())) return false;
    const note = state.note;
    publish({ operation: "restore", phase: "saving", reason: null });
    try {
      const restored = await operation(note.contentHash);
      if (state.draft !== null) {
        publish({ phase: "conflict", operation: null });
        return false;
      }
      publish({
        note: restored, editorContentMd: restored.contentMd, phase: "saved", operation: null,
        editorVersion: editorVersion + 1,
      });
      return true;
    } catch (error) {
      if (errorReason(error) === NOTE_EDIT_CONFLICT) {
        publish({ phase: "conflict", operation: null, draft: state.draft ?? note.contentMd });
        return false;
      }
      publish({ phase: state.draft === null ? "saved" : "saving", operation: null });
      if (state.draft !== null) scheduleSave();
      throw error;
    } finally {
      onWrite?.();
    }
  }

  async function runAfterSave<T>(action: () => T | Promise<T>): Promise<T | undefined> {
    const version = state.editorVersion;
    if (await flush() && cleanCheckpoint() !== null && version === state.editorVersion) return action();
  }

  return {
    getSnapshot: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    cleanCheckpoint, replace, reload, edit, flush, runAfterSave, saveAsCopy, discardAndReload, restore,
  };
}

export type NoteSave = ReturnType<typeof createNoteSave>;
