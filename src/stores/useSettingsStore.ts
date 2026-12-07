import { create } from "zustand";
import { api, isTauriRuntime, setAttachmentsDir } from "@/lib/tauri";
import type { AppInfo, AppSettings, ThemePreference } from "@/types";

const COLOR_SCHEME_STORAGE_KEY = "fleeting-color-scheme";

export function applyThemeToDocument(theme: ThemePreference) {
  const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
  const value = theme === "system" ? "light dark" : theme;
  if (meta) {
    meta.content = value;
  }
  try {
    if (theme === "system") {
      localStorage.removeItem(COLOR_SCHEME_STORAGE_KEY);
    } else {
      localStorage.setItem(COLOR_SCHEME_STORAGE_KEY, theme);
    }
  } catch {
    // Ignore storage quota / privacy errors
  }
}

export function applyFontSizeToDocument(fontSize: number) {
  document.documentElement.style.setProperty("--editor-font-size", `${fontSize}px`);
}

const DEFAULT_SETTINGS: AppSettings = {
  theme: "system",
  language: "zh-CN",
  fontSize: 15,
  quickCaptureShortcut: "Control+Alt+N",
  mainWindowShortcut: "Control+Alt+M",
  autostart: false,
  leftSidebarOpen: true,
  listPaneOpen: true,
  rightSidebarOpen: false,
};

interface SettingsState {
  settings: AppSettings;
  appInfo: AppInfo | null;
  loaded: boolean;
  focusModeBackup: { left: boolean; list: boolean; right: boolean } | null;
  loadSettings: () => Promise<void>;
  applyExternalSettings: (next: AppSettings) => void;
  patchSettings: (partial: Partial<AppSettings>) => Promise<AppSettings>;
  toggleLeftSidebar: () => void;
  toggleListPane: () => void;
  toggleRightSidebar: () => void;
  toggleFocusMode: () => void;
}

export const useSettingsStore = create<SettingsState>((set, get) => ({
  settings: DEFAULT_SETTINGS,
  appInfo: null,
  loaded: false,
  focusModeBackup: null,

  loadSettings: async () => {
    if (!isTauriRuntime()) {
      applyThemeToDocument(DEFAULT_SETTINGS.theme);
      applyFontSizeToDocument(DEFAULT_SETTINGS.fontSize);
      set({ loaded: true });
      return;
    }
    const [settings, appInfo] = await Promise.all([api.getSettings(), api.getAppInfo()]);
    setAttachmentsDir(appInfo.attachmentsDir);
    applyThemeToDocument(settings.theme);
    applyFontSizeToDocument(settings.fontSize);
    set({ settings, appInfo, loaded: true });
  },

  applyExternalSettings: (next) => {
    applyThemeToDocument(next.theme);
    applyFontSizeToDocument(next.fontSize);
    set({ settings: next });
  },

  patchSettings: async (partial) => {
    const prev = get().settings;
    const merged: AppSettings = { ...prev, ...partial };
    applyThemeToDocument(merged.theme);
    applyFontSizeToDocument(merged.fontSize);
    set({ settings: merged });

    if (isTauriRuntime()) {
      try {
        const saved = await api.updateSettings(merged);
        set({ settings: saved });
        return saved;
      } catch (err) {
        // Rollback UI state if backend rejected settings (e.g. conflicting shortcut)
        applyThemeToDocument(prev.theme);
        applyFontSizeToDocument(prev.fontSize);
        set({ settings: prev });
        throw err;
      }
    }
    return merged;
  },

  toggleLeftSidebar: () => {
    const cur = get().settings;
    void get().patchSettings({ leftSidebarOpen: !cur.leftSidebarOpen });
    set({ focusModeBackup: null });
  },

  toggleListPane: () => {
    const cur = get().settings;
    void get().patchSettings({ listPaneOpen: !cur.listPaneOpen });
    set({ focusModeBackup: null });
  },

  toggleRightSidebar: () => {
    const cur = get().settings;
    void get().patchSettings({ rightSidebarOpen: !cur.rightSidebarOpen });
    set({ focusModeBackup: null });
  },

  toggleFocusMode: () => {
    const { settings, focusModeBackup } = get();
    const isCurrentlyZen =
      !settings.leftSidebarOpen && !settings.listPaneOpen && !settings.rightSidebarOpen;
    if (isCurrentlyZen) {
      const restore = focusModeBackup ?? { left: true, list: true, right: false };
      set({ focusModeBackup: null });
      void get().patchSettings({
        leftSidebarOpen: restore.left,
        listPaneOpen: restore.list,
        rightSidebarOpen: restore.right,
      });
    } else {
      set({
        focusModeBackup: {
          left: settings.leftSidebarOpen,
          list: settings.listPaneOpen,
          right: settings.rightSidebarOpen,
        },
      });
      void get().patchSettings({
        leftSidebarOpen: false,
        listPaneOpen: false,
        rightSidebarOpen: false,
      });
    }
  },
}));
