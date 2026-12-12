import { create } from "zustand";
import { api, isTauriRuntime, setAttachmentsDir } from "@/lib/tauri";
import { applyAppearance } from "@/lib/appearance";
import type { AppInfo, AppSettings } from "@/types";

export function applyFontSizeToDocument(fontSize: number) {
  document.documentElement.style.setProperty("--editor-font-size", `${fontSize}px`);
}

const DEFAULT_SETTINGS: AppSettings = {
  theme: "system",
  themeMotion: true,
  language: "zh-CN",
  fontSize: 16,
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

// Only the main window writes settings. Rebase queued partial changes on the
// last confirmed values so an unsuccessful hotkey change cannot leak into a later save.
let confirmed = DEFAULT_SETTINGS;
let queue: Promise<void> = Promise.resolve();
const pending: Partial<AppSettings>[] = [];

export const useSettingsStore = create<SettingsState>((set, get) => ({
  settings: DEFAULT_SETTINGS,
  appInfo: null,
  loaded: false,
  focusModeBackup: null,

  loadSettings: async () => {
    if (!isTauriRuntime()) {
      applyAppearance(DEFAULT_SETTINGS.theme, DEFAULT_SETTINGS.themeMotion);
      applyFontSizeToDocument(DEFAULT_SETTINGS.fontSize);
      set({ loaded: true });
      return;
    }
    const [settings, appInfo] = await Promise.all([api.getSettings(), api.getAppInfo()]);
    confirmed = settings;
    setAttachmentsDir(appInfo.attachmentsDir);
    applyAppearance(settings.theme, settings.themeMotion);
    applyFontSizeToDocument(settings.fontSize);
    set({ settings, appInfo, loaded: true });
  },

  applyExternalSettings: (next) => {
    applyAppearance(next.theme, next.themeMotion);
    applyFontSizeToDocument(next.fontSize);
    set({ settings: next });
  },

  patchSettings: (partial) => {
    pending.push(partial);
    get().applyExternalSettings({ ...get().settings, ...partial });
    const write = queue.then(async () => {
      const next = { ...confirmed, ...partial };
      try {
        confirmed = isTauriRuntime() ? await api.updateSettings(next) : next;
        return confirmed;
      } finally {
        pending.shift();
        get().applyExternalSettings(Object.assign({}, confirmed, ...pending));
      }
    });
    queue = write.then(() => {}, () => {});
    return write;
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
