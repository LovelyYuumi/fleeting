import { create } from "zustand";
import { api, isTauriRuntime } from "@/lib/tauri";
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
  loading: boolean;
  savingState: "idle" | "saving" | "saved";
  toastMessage: string | null;

  refreshAll: (preserveSelection?: boolean) => Promise<void>;
  refreshSummariesOnly: () => Promise<void>;
  selectNote: (noteId: string | null) => Promise<void>;
  selectNoteAndReveal: (noteId: string) => Promise<void>;
  setView: (view: SmartView) => Promise<void>;
  setTagFilter: (tag: string | null) => Promise<void>;
  setSortBy: (sortBy: SortBy) => Promise<void>;
  setSearchQuery: (query: string) => Promise<void>;
  createNewNote: (initialMd?: string) => Promise<Note | null>;
  saveActiveNoteContent: (noteId: string, contentMd: string) => Promise<void>;
  togglePin: (noteId: string) => Promise<void>;
  softDelete: (noteId: string) => Promise<void>;
  restoreNote: (noteId: string) => Promise<void>;
  permanentDelete: (noteId: string) => Promise<void>;
  emptyTrash: () => Promise<void>;
  renameTag: (oldName: string, newName: string) => Promise<void>;
  loadRevisions: (noteId: string) => Promise<void>;
  restoreRevision: (noteId: string, revisionId: number) => Promise<void>;
  selectAdjacentNote: (delta: -1 | 1) => Promise<void>;
  showToast: (msg: string) => void;
}

let toastTimer: number | null = null;

export const useNotesStore = create<NotesState>((set, get) => ({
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
  loading: false,
  savingState: "idle",
  toastMessage: null,

  showToast: (msg: string) => {
    if (toastTimer !== null) window.clearTimeout(toastTimer);
    set({ toastMessage: msg });
    toastTimer = window.setTimeout(() => {
      set({ toastMessage: null });
      toastTimer = null;
    }, 2800);
  },

  refreshAll: async (preserveSelection = true) => {
    if (!isTauriRuntime()) return;
    const { view, selectedTag, sortBy, searchQuery, selectedNoteId } = get();
    set({ loading: true });
    try {
      const [notes, counts, tags] = await Promise.all([
        api.listNotes({
          view,
          tag: selectedTag,
          sortBy,
          query: searchQuery.trim() || undefined,
        }),
        api.getSidebarCounts(),
        api.listTagsWithCounts(),
      ]);

      let nextSelected = preserveSelection ? selectedNoteId : null;
      if (nextSelected && !notes.some((n) => n.id === nextSelected)) {
        nextSelected = notes[0]?.id ?? null;
      } else if (!nextSelected && notes.length > 0) {
        nextSelected = notes[0].id;
      }

      let activeNote: Note | null = null;
      if (nextSelected) {
        try {
          activeNote = await api.getNote(nextSelected);
        } catch {
          activeNote = null;
        }
      }

      set({
        notes,
        counts,
        tags,
        selectedNoteId: activeNote?.id ?? null,
        activeNote,
        loading: false,
      });

      if (activeNote) {
        void get().loadRevisions(activeNote.id);
      } else {
        set({ revisions: [] });
      }
    } catch (err) {
      console.error("Failed to refresh notes:", err);
      set({ loading: false });
    }
  },

  refreshSummariesOnly: async () => {
    if (!isTauriRuntime()) return;
    const { view, selectedTag, sortBy, searchQuery } = get();
    try {
      const [notes, counts, tags] = await Promise.all([
        api.listNotes({
          view,
          tag: selectedTag,
          sortBy,
          query: searchQuery.trim() || undefined,
        }),
        api.getSidebarCounts(),
        api.listTagsWithCounts(),
      ]);
      set({ notes, counts, tags });
    } catch (err) {
      console.error("Failed to refresh summaries:", err);
    }
  },

  selectNote: async (noteId) => {
    if (!noteId) {
      set({ selectedNoteId: null, activeNote: null, revisions: [] });
      return;
    }
    set({ selectedNoteId: noteId });
    if (!isTauriRuntime()) return;
    try {
      const note = await api.getNote(noteId);
      set({ activeNote: note, selectedNoteId: note.id });
      void get().loadRevisions(note.id);
    } catch (err) {
      console.error("Failed to load note:", err);
    }
  },

  selectNoteAndReveal: async (noteId) => {
    if (!isTauriRuntime()) return;
    const { notes, view, selectedTag, searchQuery } = get();
    const inCurrentList = notes.some((n) => n.id === noteId);
    if (!inCurrentList && (view !== "all" || selectedTag !== null || searchQuery.trim() !== "")) {
      set({ view: "all", selectedTag: null, searchQuery: "" });
      await get().refreshSummariesOnly();
    }
    await get().selectNote(noteId);
  },

  setView: async (view) => {
    set({ view, selectedTag: null });
    await get().refreshAll(false);
  },

  setTagFilter: async (tag) => {
    set({ selectedTag: tag, view: "all" });
    await get().refreshAll(false);
  },

  setSortBy: async (sortBy) => {
    set({ sortBy });
    await get().refreshAll(true);
  },

  setSearchQuery: async (searchQuery) => {
    set({ searchQuery });
    await get().refreshAll(true);
  },

  createNewNote: async (initialMd = "") => {
    if (!isTauriRuntime()) return null;
    const { selectedTag } = get();
    const seed =
      initialMd || (selectedTag ? `\n\n#${selectedTag}` : "");
    const created = await api.createNote(seed);
    set({ view: "all", selectedNoteId: created.id, activeNote: created });
    await get().refreshAll(true);
    return created;
  },

  saveActiveNoteContent: async (noteId, contentMd) => {
    if (!isTauriRuntime()) return;
    set({ savingState: "saving" });
    try {
      const updated = await api.updateNote(noteId, contentMd);
      const { selectedNoteId } = get();
      if (selectedNoteId === noteId) {
        set({ activeNote: updated, savingState: "saved" });
      }
      // Refresh summaries, counts, and tags silently without resetting editor selection
      const { view, selectedTag, sortBy, searchQuery } = get();
      const [notes, counts, tags] = await Promise.all([
        api.listNotes({
          view,
          tag: selectedTag,
          sortBy,
          query: searchQuery.trim() || undefined,
        }),
        api.getSidebarCounts(),
        api.listTagsWithCounts(),
      ]);
      set({ notes, counts, tags });
    } catch (err) {
      console.error("Failed to save note:", err);
      set({ savingState: "idle" });
    }
  },

  togglePin: async (noteId) => {
    if (!isTauriRuntime()) return;
    await api.togglePinNote(noteId);
    await get().refreshAll(true);
  },

  softDelete: async (noteId) => {
    if (!isTauriRuntime()) return;
    await api.softDeleteNote(noteId);
    await get().refreshAll(true);
  },

  restoreNote: async (noteId) => {
    if (!isTauriRuntime()) return;
    await api.restoreNote(noteId);
    await get().refreshAll(true);
  },

  permanentDelete: async (noteId) => {
    if (!isTauriRuntime()) return;
    await api.permanentDeleteNote(noteId);
    await get().refreshAll(true);
  },

  emptyTrash: async () => {
    if (!isTauriRuntime()) return;
    await api.emptyTrash();
    await get().refreshAll(false);
  },

  renameTag: async (oldName, newName) => {
    if (!isTauriRuntime()) return;
    await api.renameTag(oldName, newName);
    if (get().selectedTag === oldName) {
      set({ selectedTag: newName });
    }
    await get().refreshAll(true);
  },

  loadRevisions: async (noteId) => {
    if (!isTauriRuntime()) return;
    try {
      const revisions = await api.listNoteRevisions(noteId);
      if (get().selectedNoteId === noteId) {
        set({ revisions });
      }
    } catch (err) {
      console.error("Failed to load revisions:", err);
    }
  },

  restoreRevision: async (noteId, revisionId) => {
    if (!isTauriRuntime()) return;
    const restored = await api.restoreNoteRevision(noteId, revisionId);
    set({ activeNote: restored });
    await get().refreshAll(true);
    await get().loadRevisions(noteId);
  },

  selectAdjacentNote: async (delta) => {
    const { notes, selectedNoteId } = get();
    if (notes.length === 0) return;
    const idx = notes.findIndex((n) => n.id === selectedNoteId);
    const nextIdx =
      idx === -1
        ? 0
        : Math.max(0, Math.min(notes.length - 1, idx + delta));
    const target = notes[nextIdx];
    if (target && target.id !== selectedNoteId) {
      await get().selectNote(target.id);
    }
  },
}));
