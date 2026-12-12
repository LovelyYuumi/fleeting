import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Note } from "@/types";
import { api } from "@/lib/tauri";
import { createNotesStore } from "@/stores/useNotesStore";
import { createNoteSave, NOTE_EDIT_CONFLICT } from "./noteSave";

vi.mock("@/lib/tauri", () => ({
  isTauriRuntime: () => true,
  api: {
    getNote: vi.fn(), updateNote: vi.fn(), createNote: vi.fn(), restoreNoteRevision: vi.fn(),
    listNotes: vi.fn(), getSidebarCounts: vi.fn(), listTagsWithCounts: vi.fn(), listNoteRevisions: vi.fn(),
    softDeleteNote: vi.fn(),
  },
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

function note(id: string, contentMd = id, deletedAt: number | null = null): Note {
  return {
    id, contentMd, title: id, contentHash: `hash:${contentMd}`, deletedAt,
    plainText: contentMd, excerpt: contentMd, isPinned: false, isArchived: false,
    todoTotal: 0, todoDone: 0, wordCount: 0, hasImage: false, tags: [],
    syncVersion: 1, createdAt: 0, updatedAt: 0,
  };
}

function setupEditor() {
  const update = vi.fn<(id: string, md: string, hash: string) => Promise<Note>>();
  const create = vi.fn<(md: string) => Promise<Note>>();
  const read = vi.fn<(id: string) => Promise<Note>>();
  const editor = createNoteSave({ update, create, read });
  editor.replace(note("a"), editor.cleanCheckpoint());
  const edit = (md: string) => editor.edit(editor.getSnapshot().editorVersion, md);
  return { editor, edit, update, create, read };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.resetAllMocks();
});

describe("save controller shared by main and pinned windows", () => {
  it("serializes only the final document and blocks switches with a pending attachment", async () => {
    const { editor, update } = setupEditor();
    const version = editor.getSnapshot().editorVersion;
    const first = vi.fn(() => "first");
    const last = vi.fn(() => "last");
    editor.edit(version, first);
    const visible = editor.getVisibleSnapshot();
    editor.edit(version, last);
    expect(editor.getVisibleSnapshot()).toBe(visible);
    expect(editor.cleanCheckpoint()).toBeNull();
    update.mockResolvedValueOnce(note("a", "last"));
    const release = editor.watchPendingWork(() => true);
    const close = vi.fn();
    await editor.runAfterSave(close);
    expect(first).not.toHaveBeenCalled();
    expect(last).toHaveBeenCalledOnce();
    expect(close).not.toHaveBeenCalled();
    release();
    await editor.runAfterSave(close);
    expect(close).toHaveBeenCalledOnce();
  });

  it("persists the first real input once and drains edits received during creation", async () => {
    const created = deferred<Note>();
    const create = vi.fn(() => created.promise);
    const update = vi.fn(async () => note("new", "second"));
    const editor = createNoteSave({ create, update, read: vi.fn() });
    editor.startBlank(0);
    const version = editor.getSnapshot().editorVersion;
    editor.edit(version, " ");
    await editor.flush();
    expect(create).not.toHaveBeenCalled();
    editor.edit(version, "first");
    const flush = editor.flush();
    await Promise.resolve();
    editor.edit(version, "second");
    created.resolve(note("new", "first"));
    expect(await flush).toBe(true);
    expect(create).toHaveBeenCalledOnce();
    expect(update).toHaveBeenCalledWith("new", "second", "hash:first");
    expect(editor.getSnapshot()).toMatchObject({ composingNew: false, editorVersion: version, draft: null });
  });

  it("debounces, serializes writes and keeps newer text pending until its own write succeeds", async () => {
    const { editor, edit, update } = setupEditor();
    const first = deferred<Note>();
    const second = deferred<Note>();
    update.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);

    edit("one");
    await vi.advanceTimersByTimeAsync(319);
    expect(update).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(update).toHaveBeenCalledWith("a", "one", "hash:a");

    // Undoing back to the old baseline while the first write is running still requires a second write.
    edit("a");
    const close = vi.fn(() => "closed");
    const flush = editor.runAfterSave(close);
    expect(update).toHaveBeenCalledTimes(1);
    expect(close).not.toHaveBeenCalled();
    first.resolve(note("a", "one"));
    await Promise.resolve();
    expect(update).toHaveBeenLastCalledWith("a", "a", "hash:one");
    expect(editor.getSnapshot()).toMatchObject({ phase: "saving", draft: "a" });
    second.resolve(note("a"));
    await expect(flush).resolves.toBe("closed");
    expect(close).toHaveBeenCalledOnce();
    expect(editor.getSnapshot()).toMatchObject({ phase: "saved", draft: null });
  });

  it("preserves a failed draft, blocks actions, and retries it with the same expected hash", async () => {
    const { editor, edit, update } = setupEditor();
    update.mockRejectedValueOnce("disk error").mockResolvedValueOnce(note("a", "unsaved"));
    edit("unsaved");
    const close = vi.fn(() => "closed");
    await expect(editor.runAfterSave(close)).resolves.toBeUndefined();
    expect(close).not.toHaveBeenCalled();
    expect(editor.getSnapshot()).toMatchObject({ phase: "error", draft: "unsaved", reason: "disk error" });
    await expect(editor.runAfterSave(close)).resolves.toBe("closed");
    expect(update.mock.calls).toEqual([["a", "unsaved", "hash:a"], ["a", "unsaved", "hash:a"]]);
    // Own saves must not feed older content or new undo transactions back into the live editor.
    expect(editor.getSnapshot()).toMatchObject({ editorContentMd: "a", draft: null });
  });

  it("handles edits queued while the writer settles without falsely reporting success", async () => {
    const { editor, edit, update } = setupEditor();
    update.mockResolvedValueOnce(note("a", "first")).mockResolvedValueOnce(note("a", "late"));
    const unsubscribe = editor.subscribe(() => {
      if (editor.getSnapshot().phase !== "saved") return;
      unsubscribe();
      void Promise.resolve().then(() => edit("late"));
    });
    edit("first");
    const close = vi.fn();
    await editor.runAfterSave(close);
    expect(close).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(320);
    expect(update).toHaveBeenLastCalledWith("a", "late", "hash:first");
    expect(editor.getSnapshot()).toMatchObject({ phase: "saved", draft: null });
  });

  it("ignores stale pinned reloads and preserves dirty or in-flight editor contents", async () => {
    const { editor, edit, update, read } = setupEditor();
    const old = deferred<Note>();
    read.mockReturnValueOnce(old.promise).mockResolvedValueOnce(note("a", "latest"));
    const staleReload = editor.reload("a");
    await expect(editor.reload("a")).resolves.toBe(true);
    old.resolve(note("a", "obsolete", 1));
    await expect(staleReload).resolves.toBe(false);
    expect(editor.getSnapshot().note?.contentMd).toBe("latest");

    const remote = deferred<Note>();
    const saving = deferred<Note>();
    read.mockReturnValueOnce(remote.promise);
    update.mockReturnValueOnce(saving.promise);
    const reload = editor.reload("a");
    edit("mine");
    const save = editor.flush();
    remote.resolve(note("a", "theirs"));
    await expect(reload).resolves.toBe(false);
    await expect(editor.reload("a")).resolves.toBe(false);
    expect(editor.getSnapshot()).toMatchObject({ draft: "mine", phase: "saving" });
    saving.resolve(note("a", "mine"));
    await expect(save).resolves.toBe(true);
    expect(editor.getSnapshot().note?.contentMd).toBe("mine");
  });

  it("remounts when external content returns to an earlier mounted snapshot after a local save", async () => {
    const { editor, edit, update, read } = setupEditor();
    const version = editor.getSnapshot().editorVersion;
    update.mockResolvedValueOnce(note("a", "local"));
    edit("local");
    await editor.flush();
    read.mockResolvedValueOnce(note("a"));
    await editor.reload("a");
    expect(editor.getSnapshot()).toMatchObject({ editorContentMd: "a", editorVersion: version + 1 });
    editor.edit(version, "stale editor callback");
    expect(editor.getSnapshot().draft).toBeNull();
  });

  it("does not auto-retry a conflict and saves at most one copy, including when edits race it", async () => {
    const { editor, edit, update, create } = setupEditor();
    update.mockRejectedValueOnce(NOTE_EDIT_CONFLICT);
    edit("mine");
    const close = vi.fn();
    await editor.runAfterSave(close);
    await editor.runAfterSave(close);
    expect(close).not.toHaveBeenCalled();
    expect(update).toHaveBeenCalledTimes(1);

    create.mockRejectedValueOnce("disk error");
    await editor.saveAsCopy();
    expect(editor.getSnapshot()).toMatchObject({ phase: "conflict", draft: "mine", note: { id: "a" } });
    const created = deferred<Note>();
    create.mockReturnValueOnce(created.promise);
    const savingCopy = editor.saveAsCopy();
    await editor.saveAsCopy();
    edit("newer");
    created.resolve(note("copy", "mine"));
    await savingCopy;
    expect(editor.getSnapshot()).toMatchObject({ draft: "newer", copySaved: false });
    update.mockResolvedValueOnce(note("copy", "newer"));
    await editor.saveAsCopy();
    await editor.saveAsCopy();
    expect(create).toHaveBeenCalledTimes(2); // One failed attempt, one successful creation.
    expect(update).toHaveBeenLastCalledWith("copy", "newer", "hash:mine");
    expect(editor.getSnapshot()).toMatchObject({ draft: "newer", copySaved: true, note: { id: "a" } });
  });

  it("keeps a conflict on transient reload failure or newer edits, and handles deletion and missing notes", async () => {
    const { editor, edit, update, read } = setupEditor();
    update.mockRejectedValue(NOTE_EDIT_CONFLICT);
    edit("mine");
    await editor.flush();
    read.mockRejectedValueOnce("database busy");
    await editor.discardAndReload();
    expect(editor.getSnapshot()).toMatchObject({ draft: "mine", reason: "database busy" });

    const remote = deferred<Note>();
    read.mockReturnValueOnce(remote.promise);
    const discard = editor.discardAndReload();
    edit("newer");
    remote.resolve(note("a", "theirs"));
    await discard;
    expect(editor.getSnapshot()).toMatchObject({ phase: "conflict", draft: "newer" });

    read.mockResolvedValueOnce(note("a", "deleted", 1));
    await editor.discardAndReload();
    expect(editor.getSnapshot()).toMatchObject({ note: { deletedAt: 1 }, editorContentMd: "deleted", draft: null });
    read.mockRejectedValueOnce("Not found: Note a");
    await editor.reload("a");
    expect(editor.getSnapshot().note).toBeNull();

    editor.replace(note("a"), editor.cleanCheckpoint());
    edit("orphaned draft");
    await editor.flush();
    read.mockRejectedValueOnce("Not found: Note a");
    await editor.discardAndReload();
    expect(editor.getSnapshot()).toMatchObject({ note: null, draft: null, phase: "saved" });
  });
});

describe("main store selection and history", () => {
  const a = note("a");
  const b = note("b");
  const c = note("c");

  beforeEach(() => {
    vi.mocked(api.listNotes).mockResolvedValue([a, b, c]);
    vi.mocked(api.getSidebarCounts).mockResolvedValue({ all: 3, untagged: 3, pinned: 0, todos: 0, trash: 0 });
    vi.mocked(api.listTagsWithCounts).mockResolvedValue([]);
    vi.mocked(api.listNoteRevisions).mockResolvedValue([]);
    vi.mocked(api.getNote).mockImplementation(async (id) => note(id));
  });

  it("commits the last selection, ignores older background reads and defers history, and resets editor identity", async () => {
    const { getState } = createNotesStore();
    await getState().refreshAll();
    const initialVersion = getState().editor.getSnapshot().editorVersion;
    const old = deferred<Note>();
    const atB = deferred<Note>();
    vi.mocked(api.getNote).mockReturnValueOnce(old.promise).mockReturnValueOnce(atB.promise);
    const refresh = getState().refreshAll();
    await vi.advanceTimersByTimeAsync(0);
    const selectB = getState().selectNoteAndReveal("b");
    await vi.advanceTimersByTimeAsync(0);
    expect(api.getNote).toHaveBeenLastCalledWith("b");

    await expect(getState().selectNote("c")).resolves.toBe(true);
    atB.resolve(b);
    old.resolve(note("a", "obsolete"));
    await refresh;
    await expect(selectB).resolves.toBe(false);
    expect(getState()).toMatchObject({ selectedNoteId: "c", activeNote: { id: "c" } });
    expect(getState().editor.getSnapshot().editorVersion).toBe(initialVersion + 1);

    await getState().selectNote("a");
    expect(api.listNoteRevisions).not.toHaveBeenCalled();
  });

  it("ignores an obsolete next page and avoids refreshing the sidebar when filtering", async () => {
    const { getState } = createNotesStore();
    const rows = Array.from({ length: 61 }, (_, i) => note(String(i)));
    vi.mocked(api.listNotes).mockResolvedValueOnce(rows);
    await getState().refreshAll();
    expect(getState().notes).toHaveLength(60);
    const page = deferred<Note[]>();
    vi.mocked(api.listNotes).mockReturnValueOnce(page.promise).mockResolvedValueOnce([c]);
    const next = getState().loadMore();
    expect(api.listNotes).toHaveBeenLastCalledWith(expect.objectContaining({ after: { id: "59", time: 0, pinned: false } }));
    await getState().setSearchQuery("c");
    page.resolve([b]);
    await next;
    expect(getState()).toMatchObject({ notes: [c], hasMore: false, loadingMore: false, selectedNoteId: "0" });
    expect(api.getSidebarCounts).toHaveBeenCalledOnce();
    expect(api.listTagsWithCounts).toHaveBeenCalledOnce();
  });

  it("does not commit a delayed view change after a later note selection", async () => {
    const { getState } = createNotesStore();
    await getState().refreshAll();
    const summaries = deferred<Note[]>();
    vi.mocked(api.listNotes).mockReturnValueOnce(summaries.promise);
    const browse = getState().setView("pinned");
    await vi.advanceTimersByTimeAsync(0);
    expect(api.listNotes).toHaveBeenLastCalledWith(expect.objectContaining({ view: "pinned" }));
    await expect(getState().selectNote("c")).resolves.toBe(true);
    summaries.resolve([b]);
    await browse;
    expect(getState()).toMatchObject({ view: "all", notes: [a, b, c], selectedNoteId: "c" });
  });

  it("does not switch on dirty search refresh or failed flush, and rejects stale search results", async () => {
    const { getState } = createNotesStore();
    await getState().refreshAll();
    const editor = getState().editor;
    editor.edit(editor.getSnapshot().editorVersion, "local");
    const oldResults = deferred<Note[]>();
    vi.mocked(api.listNotes).mockReturnValueOnce(oldResults.promise).mockResolvedValueOnce([c]);
    const oldSearch = getState().setSearchQuery("older");
    await getState().setSearchQuery("newer");
    oldResults.resolve([b]);
    await oldSearch;
    expect(getState()).toMatchObject({ notes: [c], selectedNoteId: "a", searchQuery: "newer" });
    vi.mocked(api.updateNote).mockRejectedValueOnce("disk error");
    await expect(getState().selectNote("c")).resolves.toBe(false);
    expect(editor.getSnapshot()).toMatchObject({ draft: "local", phase: "error" });
    expect(getState().selectedNoteId).toBe("a");
  });

  it("keeps the current draft when an edit starts during navigation, and blocks deletion after save failure", async () => {
    const { getState } = createNotesStore();
    await getState().refreshAll();
    const atB = deferred<Note>();
    vi.mocked(api.getNote).mockReturnValueOnce(atB.promise);
    const select = getState().selectNote("b");
    await vi.advanceTimersByTimeAsync(0);
    const editor = getState().editor;
    editor.edit(editor.getSnapshot().editorVersion, "local");
    atB.resolve(b);
    await expect(select).resolves.toBe(false);
    expect(getState().selectedNoteId).toBe("a");
    vi.mocked(api.updateNote).mockRejectedValueOnce("disk full");
    await getState().softDelete("a");
    expect(api.softDeleteNote).not.toHaveBeenCalled();
    expect(editor.getSnapshot()).toMatchObject({ draft: "local", phase: "error" });
  });

  it("restores with the flushed hash and never invokes restore when autosave fails", async () => {
    const { getState } = createNotesStore();
    await getState().refreshAll();
    const editor = getState().editor;
    editor.edit(editor.getSnapshot().editorVersion, "local");
    vi.mocked(api.updateNote).mockRejectedValueOnce("disk error").mockResolvedValueOnce(note("a", "local"));
    vi.mocked(api.restoreNoteRevision).mockRejectedValueOnce(NOTE_EDIT_CONFLICT);
    await expect(getState().restoreRevision("a", 3)).resolves.toBe(false);
    expect(api.restoreNoteRevision).not.toHaveBeenCalled();
    await expect(getState().restoreRevision("a", 3)).resolves.toBe(false);
    expect(api.restoreNoteRevision).toHaveBeenCalledWith("a", 3, "hash:local");
    expect(editor.getSnapshot()).toMatchObject({ phase: "conflict", draft: "local" });
  });
});
