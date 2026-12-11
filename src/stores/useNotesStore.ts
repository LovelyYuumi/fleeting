import { create } from "zustand";
import { api, isTauriRuntime } from "@/lib/tauri";
import { createNoteSave, readNoteOrMissing, type NoteSave } from "@/lib/noteSave";
import type {
  Note,
  NoteRevision,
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
  revisions: NoteRevision[];
  counts: SidebarCounts;
  tags: TagCount[];
  view: SmartView;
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
  createNewNote: (initialMd?: string) => Promise<Note | null>;
  togglePin: (noteId: string) => Promise<void>;
  softDelete: (noteId: string) => Promise<void>;
  restoreNote: (noteId: string) => Promise<void>;
  permanentDelete: (noteId: string) => Promise<void>;
  emptyTrash: () => Promise<void>;
  renameTag: (oldName: string, newName: string) => Promise<void>;
  restoreRevision: (noteId: string, revisionId: number) => Promise<boolean>;
  selectAdjacentNote: (delta: -1 | 1) => Promise<boolean>;
  showToast: (msg: string) => void;
}

type Filters = Pick<NotesState, "view" | "selectedTag" | "sortBy" | "searchQuery">;

export function createNotesStore() {
  return create<NotesState>((set, get) => {
    let toastTimer: ReturnType<typeof setTimeout> | undefined;
    let navigationId = 0;
    let navigating = false;
    let intendedNoteId: string | null = null;
    let summariesId = 0;
    let refreshId = 0;
    let revisionsId = 0;

    const editor = createNoteSave({
      update: api.updateNote,
      create: api.createNote,
      read: api.getNote,
      onWrite: () => {
        // Catch edits from another window that arrived during our IPC write.
        void refresh(true);
      },
    });

    editor.subscribe(() => {
      const { note } = editor.getSnapshot();
      const previous = get().activeNote;
      if (previous === note) return;
      const changedNote = previous?.id !== note?.id;
      set({ activeNote: note, selectedNoteId: note?.id ?? null, ...(changedNote && { revisions: [] }) });
      if (note && (changedNote || previous?.contentHash !== note.contentHash)) {
        void loadRevisions(note.id);
      }
    });

    async function loadRevisions(noteId: string) {
      const request = ++revisionsId;
      try {
        const revisions = await api.listNoteRevisions(noteId);
        if (request === revisionsId && get().selectedNoteId === noteId) set({ revisions });
      } catch (err) {
        console.error("Failed to load revisions:", err);
      }
    }

    async function readSummaries(filters: Filters) {
      const [notes, counts, tags] = await Promise.all([
        api.listNotes({
          view: filters.view,
          tag: filters.selectedTag,
          sortBy: filters.sortBy,
          query: filters.searchQuery.trim() || undefined,
        }),
        api.getSidebarCounts(),
        api.listTagsWithCounts(),
      ]);
      return { notes, counts, tags };
    }

    async function refreshSummaries() {
      const request = ++summariesId;
      const summaries = await readSummaries(get());
      if (request === summariesId) set(summaries);
      return summaries.notes;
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
        if (isCurrent()) editor.replace(note, checkpoint);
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

    async function select(noteId: string, reveal = false) {
      return (await navigate(noteId, async (valid, checkpoint) => {
        const note = await readNoteOrMissing(api.getNote, noteId);
        if (!valid() || !note) return false;
        const { notes, view, selectedTag, searchQuery } = get();
        if (reveal && !notes.some((item) => item.id === noteId)) {
          if (view !== (note.deletedAt === null ? "all" : "trash") || selectedTag || searchQuery) {
            set({ view: note.deletedAt === null ? "all" : "trash", selectedTag: null, searchQuery: "" });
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
      revisions: [],
      counts: { all: 0, pinned: 0, todos: 0, trash: 0 },
      tags: [],
      view: "all",
      selectedTag: null,
      sortBy: "updated",
      searchQuery: "",
      toastMessage: null,

      showToast: (msg) => {
        clearTimeout(toastTimer);
        set({ toastMessage: msg });
        toastTimer = setTimeout(() => set({ toastMessage: null }), 2800);
      },
      refreshAll: () => refresh(true),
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
      setView: (view) => browse({ view, selectedTag: null }),
      setTagFilter: (selectedTag) => browse({ selectedTag, view: "all" }),
      setSortBy: async (sortBy) => {
        set({ sortBy });
        await refresh(true);
      },
      setSearchQuery: async (searchQuery) => {
        navigationId++;
        navigating = false;
        intendedNoteId = null;
        set({ searchQuery });
        // Search remains usable during a failed save, without replacing the dirty editor.
        await refresh();
      },
      createNewNote: async (initialMd = "") => {
        return (await navigate(null, async (valid, checkpoint) => {
          const { selectedTag } = get();
          const created = await api.createNote(initialMd || (selectedTag ? `\n\n#${selectedTag}` : ""));
          if (!valid()) return null;
          set({ view: "all", selectedTag: null, searchQuery: "" });
          editor.replace(created, checkpoint);
          void get().refreshSummariesOnly();
          return created;
        })) ?? null;
      },
      togglePin: (id) => mutate(() => api.togglePinNote(id), true),
      softDelete: (id) => mutate(() => api.softDeleteNote(id)),
      restoreNote: (id) => mutate(() => api.restoreNote(id)),
      permanentDelete: (id) => mutate(() => api.permanentDeleteNote(id)),
      emptyTrash: () => mutate(() => api.emptyTrash()),
      renameTag: (oldName, newName) => mutate(async () => {
        await api.renameTag(oldName, newName);
        if (get().selectedTag === oldName) set({ selectedTag: newName });
      }),
      restoreRevision: (id, revisionId) => editor.restore(id, (hash) => api.restoreNoteRevision(id, revisionId, hash)),
      selectAdjacentNote: async (delta) => {
        const { notes, selectedNoteId } = get();
        const index = notes.findIndex((note) => note.id === (intendedNoteId ?? selectedNoteId));
        const target = notes[index === -1 ? 0 : Math.max(0, Math.min(notes.length - 1, index + delta))];
        return target ? select(target.id) : false;
      },
    };
  });
}

export const useNotesStore = createNotesStore();
