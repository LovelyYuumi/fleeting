import { create } from "zustand";
import { api, isTauriRuntime } from "@/lib/tauri";
import { createNoteSave, readNoteOrMissing, type NoteSave } from "@/lib/noteSave";
import type {
  Note,
  NoteFilter,
  NoteSummary,
  SidebarCounts,
  SmartView,
  SortBy,
  TagCount,
} from "@/types";

interface NotesState {
  editor: NoteSave;
  notes: NoteSummary[];
  selectedNoteId: string | null;
  activeNote: Note | null;
  hasMore: boolean;
  loadingMore: boolean;
  loadingResults: boolean;
  resultsError: boolean;
  loadMore: () => Promise<void>;
  counts: SidebarCounts;
  tags: TagCount[];
  view: SmartView;
  days: number;
  openFilters: (filters: Filters) => Promise<void>;
  revisit: (id: string, filters: Filters, anchor?: string, loaded?: number) => Promise<boolean>;
  selectedTag: string | null;
  sortBy: SortBy;
  searchQuery: string;
  toastMessage: string | null;

  refreshAll: () => Promise<void>;
  refreshSummariesOnly: () => Promise<void>;
  selectNote: (noteId: string) => Promise<boolean>;
  selectNoteAndReveal: (noteId: string) => Promise<boolean>;
  setView: (view: SmartView) => Promise<void>;
  setTagFilter: (tag: string | null) => Promise<void>;
  setSortBy: (sortBy: SortBy) => Promise<void>;
  setSearchQuery: (query: string) => Promise<void>;
  createNewNote: (initialTag?: string) => Promise<boolean>;
  togglePin: (noteId: string) => Promise<void>;
  softDelete: (noteId: string) => Promise<boolean>;
  restoreNote: (noteId: string) => Promise<void>;
  permanentDelete: (noteId: string) => Promise<void>;
  emptyTrash: () => Promise<void>;
  renameTag: (oldName: string, newName: string) => Promise<void>;
  restoreRevision: (noteId: string, revisionId: number) => Promise<boolean>;
  selectAdjacentNote: (delta: -1 | 1) => Promise<boolean>;
  showToast: (msg: string) => void;
}

export type Filters = Pick<NotesState, "days" | "view" | "selectedTag" | "sortBy" | "searchQuery">;

export function createNotesStore() {
  return create<NotesState>((set, get) => {
    let toastTimer: ReturnType<typeof setTimeout> | undefined;
    let navigationId = 0;
    let navigating = false;
    let intendedNoteId: string | null = null;
    let summariesId = 0;
    let refreshId = 0;
    const pageSize = 60;
    let reconcileAfterSave = false;

    const editor: NoteSave = createNoteSave({
      update: async (id, md, hash) => {
        const previous = editor.getSnapshot().note;
        const saved = await api.updateNote(id, md, hash);
        const { notes, sortBy, searchQuery, view, selectedTag } = get();
        const tagsChanged = previous?.tags.join("\n") !== saved.tags.join("\n");
        const tasksChanged = previous?.todoTotal !== saved.todoTotal || previous?.todoDone !== saved.todoDone;
        if (searchQuery || get().days || tagsChanged || tasksChanged || view !== "all" || selectedTag ||
            previous?.isPinned !== saved.isPinned || !notes.some((n) => n.id === id)) {
          void get().refreshSummariesOnly();
        } else {
          // A text-only update does not invalidate sidebar counts or other rows.
          const next = notes.map((row) => row.id === id ? saved : row);
          if (sortBy === "updated") next.sort((a, b) =>
            Number(b.isPinned) - Number(a.isPinned) || b.updatedAt - a.updatedAt || b.id.localeCompare(a.id));
          summariesId++;
          set({ notes: next, loadingMore: false, loadingResults: false });
        }
        return saved;
      },
      create: api.createNote,
      read: api.getNote,
      onWrite: () => {
        // Reconcile another window's write that may have arrived during our own IPC.
        if (reconcileAfterSave) {
          reconcileAfterSave = false;
          void refresh(true);
        }
      },
    });

    editor.subscribe(() => {
      const { note } = editor.getSnapshot();
      if (get().activeNote !== note) set({ activeNote: note, selectedNoteId: note?.id ?? null });
    });

    async function readPage(filters: Filters, after?: NoteFilter["after"]) {
      const rows = await api.listNotes({
        view: filters.view,
        since: filters.days ? Date.now() - filters.days * 86400000 : undefined,
        tag: filters.selectedTag,
        sortBy: filters.sortBy,
        query: filters.searchQuery.trim() || undefined,
        after,
      });
      return { notes: rows.slice(0, pageSize), hasMore: rows.length > pageSize };
    }

    async function readSummaries(filters: Filters) {
      const [page, counts, tags] = await Promise.all([
        readPage(filters), api.getSidebarCounts(), api.listTagsWithCounts(),
      ]);
      return { ...page, counts, tags, loadingMore: false, loadingResults: false, resultsError: false };
    }

    async function refreshSummaries() {
      const request = ++summariesId;
      try {
        const summaries = await readSummaries(get());
        if (request === summariesId) set(summaries);
        return summaries.notes;
      } catch (error) {
        if (request === summariesId) set({ loadingMore: false, loadingResults: false, resultsError: true });
        throw error;
      }
    }

    async function loadMore() {
      const state = get();
      const last = state.notes.at(-1);
      if (!last || !state.hasMore || state.loadingMore || state.loadingResults) return;
      const request = summariesId;
      set({ loadingMore: true });
      try {
        const page = await readPage(state, {
          id: last.id, pinned: last.isPinned,
          time: last.deletedAt ?? (state.sortBy === "created" ? last.createdAt : last.updatedAt),
        });
        if (request !== summariesId) return;
        const existing = new Set(state.notes.map((n) => n.id));
        set({ notes: [...state.notes, ...page.notes.filter(n => !existing.has(n.id))],
          hasMore: page.hasMore, resultsError: false });
      } catch {
        if (request === summariesId) set({ resultsError: true });
      } finally {
        if (request === summariesId) set({ loadingMore: false });
      }
    }

    async function refresh(keepActive = false) {
      if (!isTauriRuntime()) return;
      const request = ++refreshId;
      const intent = navigationId;
      const checkpoint = navigating ? null : editor.cleanCheckpoint();
      const current = editor.getSnapshot().note;
      const isCurrent = () => request === refreshId && intent === navigationId &&
        checkpoint !== null && editor.cleanCheckpoint() === checkpoint;
      try {
        const notes = await refreshSummaries();
        if (!isCurrent()) return;
        const id = current && (keepActive || notes.some((note) => note.id === current.id))
          ? current.id : notes[0]?.id;
        let note = id ? await readNoteOrMissing(api.getNote, id) : null;
        if (!isCurrent()) return;
        const movedToOtherView = current && note?.id === current.id &&
          note.deletedAt !== current.deletedAt && (note.deletedAt !== null) !== (get().view === "trash");
        if ((!note || movedToOtherView) && id === current?.id) {
          const fallback = notes.find((item) => item.id !== id);
          note = fallback ? await readNoteOrMissing(api.getNote, fallback.id) : null;
        }
        if (!isCurrent() || checkpoint === null) return;
        if (!note && get().counts.all === 0 && get().view === "all" && !get().selectedTag && !get().searchQuery) {
          if (!editor.getSnapshot().composingNew) editor.startBlank(checkpoint);
        } else if (!keepActive || !editor.getSnapshot().composingNew) {
          editor.replace(note, checkpoint);
        }
      } catch (err) {
        console.error("Failed to refresh notes:", err);
      }
    }

    async function navigate<T>(target: string | null, action: (valid: () => boolean, checkpoint: number) => Promise<T>) {
      if (!isTauriRuntime()) return;
      const intent = ++navigationId;
      intendedNoteId = target;
      navigating = true;
      try {
        if (!(await editor.flush()) || intent !== navigationId) return;
        const checkpoint = editor.cleanCheckpoint();
        if (checkpoint === null) return;
        return await action(() => intent === navigationId && editor.cleanCheckpoint() === checkpoint, checkpoint);
      } finally {
        if (intent === navigationId) {
          navigating = false;
          intendedNoteId = null;
        }
      }
    }

    async function select(noteId: string, reveal = false, previous?: Filters, anchor?: string, loaded = 0) {
      return (await navigate(noteId, async (valid, checkpoint) => {
        const note = await readNoteOrMissing(api.getNote, noteId);
        if (!valid() || !note) return false;
        const { notes, view, selectedTag, searchQuery } = get();
        if (previous) {
          const summaries = await readSummaries(previous);
          if (!valid()) return false;
          // Recover the previous viewport without enumerating an entire library
          // when the anchor was deleted or no longer matches its filter.
          while (anchor && summaries.hasMore && summaries.notes.length <= loaded &&
              !summaries.notes.some(n => n.id === anchor)) {
            const last = summaries.notes.at(-1);
            if (!last) break;
            const page = await readPage(previous, {
              id: last.id, pinned: last.isPinned,
              time: last.deletedAt ?? (previous.sortBy === "created" ? last.createdAt : last.updatedAt),
            });
            if (!valid()) return false;
            if (!page.notes.length) { summaries.hasMore = false; break; }
            summaries.notes.push(...page.notes);
            summaries.hasMore = page.hasMore;
          }
          summariesId++;
          set({ ...previous, ...summaries });
        } else if (reveal && !notes.some((item) => item.id === noteId)) {
          if (view !== (note.deletedAt === null ? "all" : "trash") || selectedTag || searchQuery || get().days) {
            set({ view: note.deletedAt === null ? "all" : "trash", selectedTag: null, searchQuery: "", days: 0 });
            void get().refreshSummariesOnly();
          }
        }
        return editor.replace(note, checkpoint);
      })) ?? false;
    }

    async function browse(changes: Partial<Filters>) {
      await navigate(null, async (valid, checkpoint) => {
        const filters = { ...get(), ...changes };
        const summaries = await readSummaries(filters);
        if (!valid()) return;
        const first = summaries.notes[0];
        const note = first ? await readNoteOrMissing(api.getNote, first.id) : null;
        if (!valid()) return;
        summariesId++;
        set({ ...changes, ...summaries });
        editor.replace(note, checkpoint);
        if (get().sortBy !== filters.sortBy) void get().refreshSummariesOnly();
      });
    }

    async function mutate(action: () => Promise<unknown>, keepActive = false) {
      if (!isTauriRuntime()) return;
      await editor.runAfterSave(async () => {
        await action();
        await refresh(keepActive);
      });
    }

    return {
      editor,
      notes: [],
      selectedNoteId: null,
      activeNote: null,
      hasMore: false, loadingMore: false, loadingResults: false, resultsError: false, loadMore,
      counts: { all: 0, untagged: 0, pinned: 0, todos: 0, trash: 0 },
      tags: [],
      view: "all",
      days: 0,
      openFilters: browse,
      revisit: (id, filters, anchor, loaded) => select(id, false, filters, anchor, loaded),
      selectedTag: null,
      sortBy: "updated",
      searchQuery: "",
      toastMessage: null,

      showToast: (msg) => {
        clearTimeout(toastTimer);
        set({ toastMessage: msg });
        toastTimer = setTimeout(() => set({ toastMessage: null }), 2800);
      },
      refreshAll: () => {
        if (editor.cleanCheckpoint() === null) reconcileAfterSave = true;
        return refresh(true);
      },
      refreshSummariesOnly: async () => {
        if (!isTauriRuntime()) return;
        try {
          await refreshSummaries();
        } catch (err) {
          console.error("Failed to refresh summaries:", err);
        }
      },
      selectNote: (id) => select(id),
      selectNoteAndReveal: (id) => select(id, true),
      setView: (view) => browse({ view, selectedTag: null, days: 0 }),
      setTagFilter: (selectedTag) => browse({ selectedTag, view: "all", days: 0 }),
      setSortBy: async (sortBy) => {
        set({ sortBy });
        await refresh(true);
      },
      setSearchQuery: async (searchQuery) => {
        navigationId++;
        navigating = false;
        intendedNoteId = null;
        const request = ++summariesId;
        set({ searchQuery, loadingResults: true, loadingMore: false, resultsError: false });
        try {
          const page = await readPage(get());
          if (request === summariesId) set({ ...page, loadingResults: false });
        } catch {
          if (request === summariesId) set({ loadingResults: false, resultsError: true });
        }
      },
      createNewNote: async (initialTag?: string) => (await navigate(null, async (_, checkpoint) => {
        const tag = initialTag ?? get().selectedTag;
        if (!editor.startBlank(checkpoint, tag ? "\n\n#" + tag : "")) return false;
        set({ view: "all", selectedTag: null, searchQuery: "", days: 0 });
        void get().refreshSummariesOnly();
        return true;
      })) ?? false,
      togglePin: (id) => mutate(() => api.togglePinNote(id), true),
      softDelete: async (id) => {
        let moved = false;
        await mutate(async () => {
          await api.softDeleteNote(id);
          moved = true;
        });
        return moved;
      },
      restoreNote: (id) => mutate(() => api.restoreNote(id)),
      permanentDelete: (id) => mutate(() => api.permanentDeleteNote(id)),
      emptyTrash: () => mutate(() => api.emptyTrash()),
      renameTag: (oldName, newName) => mutate(async () => {
        await api.renameTag(oldName, newName);
        if (get().selectedTag === oldName) set({ selectedTag: newName });
      }),
      restoreRevision: async (id, revisionId) => {
        const restored = await editor.restore(id, (hash) => api.restoreNoteRevision(id, revisionId, hash));
        if (restored) void get().refreshSummariesOnly();
        return restored;
      },
      selectAdjacentNote: async (delta) => {
        const { selectedNoteId } = get();
        const index = get().notes.findIndex((note) => note.id === (intendedNoteId ?? selectedNoteId));
        if (delta > 0 && index === get().notes.length - 1 && get().hasMore) await loadMore();
        const { notes } = get();
        const target = notes[index === -1 ? 0 : Math.max(0, Math.min(notes.length - 1, index + delta))];
        return target ? select(target.id) : false;
      },
    };
  });
}

export const useNotesStore = createNotesStore();
