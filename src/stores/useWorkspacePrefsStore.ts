import { create } from "zustand";
import { api, isTauriRuntime } from "@/lib/tauri";
import type { AutoBackupConfig, SavedFilter, UserTemplate, WorkspacePrefs } from "@/types";

const DEFAULT_BACKUP: AutoBackupConfig = { parent: "", days: 0, keepCount: 5, last: 0 };

const DEFAULT_PREFS: WorkspacePrefs = {
  templates: [],
  savedFilters: [],
  foldedHeadings: {},
  autoBackup: DEFAULT_BACKUP,
  pinnedWindows: {},
};

const foldTimers = new Map<string, ReturnType<typeof setTimeout>>();

function readLegacy<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function clearLegacy(key: string) {
  try {
    localStorage.removeItem(key);
  } catch {
    // ignore storage errors
  }
}

interface WorkspacePrefsState extends WorkspacePrefs {
  loaded: boolean;
  loadPrefs: () => Promise<void>;
  setTemplates: (templates: UserTemplate[]) => Promise<void>;
  setSavedFilters: (filters: SavedFilter[]) => Promise<void>;
  setFoldedHeadings: (noteId: string, headings: number[]) => void;
  setAutoBackup: (config: AutoBackupConfig) => Promise<void>;
}

export const useWorkspacePrefsStore = create<WorkspacePrefsState>((set, get) => ({
  ...DEFAULT_PREFS,
  loaded: false,

  loadPrefs: async () => {
    if (!isTauriRuntime()) {
      set({
        templates: readLegacy<UserTemplate[]>("fleeting.templates") ?? [],
        savedFilters: readLegacy<SavedFilter[]>("fleeting.filters") ?? [],
        autoBackup: {
          ...DEFAULT_BACKUP,
          ...(readLegacy<Partial<AutoBackupConfig>>("fleeting.auto-backup") ?? {}),
        },
        loaded: true,
      });
      return;
    }

    const prefs = await api.getWorkspacePrefs();
    let { templates, savedFilters, autoBackup } = prefs;

    // One-time silent migration from legacy localStorage keys into SQLite.
    const legacyTemplates = readLegacy<UserTemplate[]>("fleeting.templates");
    if (templates.length === 0 && legacyTemplates && legacyTemplates.length > 0) {
      templates = legacyTemplates;
      void api.saveTemplates(templates).then(() => clearLegacy("fleeting.templates")).catch(() => {});
    } else if (legacyTemplates) {
      clearLegacy("fleeting.templates");
    }

    const legacyFilters = readLegacy<Array<{ name: string; filters: Omit<SavedFilter, "name"> }>>("fleeting.filters");
    if (savedFilters.length === 0 && legacyFilters && legacyFilters.length > 0) {
      savedFilters = legacyFilters
        .filter((item) => item && item.name && item.filters)
        .map((item) => ({
          name: item.name,
          view: item.filters.view ?? "all",
          selectedTag: item.filters.selectedTag ?? null,
          sortBy: item.filters.sortBy ?? "updated",
          searchQuery: item.filters.searchQuery ?? "",
          days: item.filters.days ?? 0,
        }));
      void api.saveSavedFilters(savedFilters).then(() => clearLegacy("fleeting.filters")).catch(() => {});
    } else if (legacyFilters) {
      clearLegacy("fleeting.filters");
    }

    const legacyBackup = readLegacy<Partial<AutoBackupConfig>>("fleeting.auto-backup");
    if (!autoBackup.parent && legacyBackup && typeof legacyBackup.parent === "string") {
      autoBackup = {
        parent: legacyBackup.parent,
        days: Number(legacyBackup.days) || 0,
        keepCount: Number.isFinite(legacyBackup.keepCount) ? Number(legacyBackup.keepCount) : 5,
        last: Number.isFinite(legacyBackup.last) ? Number(legacyBackup.last) : 0,
      };
      void api.saveAutoBackupConfig(autoBackup).then(() => clearLegacy("fleeting.auto-backup")).catch(() => {});
    } else if (legacyBackup) {
      clearLegacy("fleeting.auto-backup");
    }

    set({
      templates,
      savedFilters,
      foldedHeadings: prefs.foldedHeadings ?? {},
      autoBackup: { ...DEFAULT_BACKUP, ...autoBackup },
      pinnedWindows: prefs.pinnedWindows ?? {},
      loaded: true,
    });
  },

  setTemplates: async (templates) => {
    set({ templates });
    if (isTauriRuntime()) {
      await api.saveTemplates(templates);
    } else {
      localStorage.setItem("fleeting.templates", JSON.stringify(templates));
    }
  },

  setSavedFilters: async (savedFilters) => {
    set({ savedFilters });
    if (isTauriRuntime()) {
      await api.saveSavedFilters(savedFilters);
    } else {
      localStorage.setItem(
        "fleeting.filters",
        JSON.stringify(
          savedFilters.map(({ name, ...filters }) => ({ name, filters })),
        ),
      );
    }
  },

  setFoldedHeadings: (noteId, headings) => {
    const prev = get().foldedHeadings[noteId] ?? [];
    if (prev.length === headings.length && prev.every((v, i) => v === headings[i])) return;
    const next = { ...get().foldedHeadings };
    if (headings.length === 0) delete next[noteId];
    else next[noteId] = headings;
    set({ foldedHeadings: next });

    if (!isTauriRuntime()) return;
    clearTimeout(foldTimers.get(noteId));
    foldTimers.set(
      noteId,
      setTimeout(() => {
        foldTimers.delete(noteId);
        void api.saveFoldedHeadings(noteId, headings).catch(() => {});
      }, 240),
    );
  },

  setAutoBackup: async (autoBackup) => {
    set({ autoBackup });
    if (isTauriRuntime()) {
      await api.saveAutoBackupConfig(autoBackup);
    } else {
      localStorage.setItem("fleeting.auto-backup", JSON.stringify(autoBackup));
    }
  },
}));
