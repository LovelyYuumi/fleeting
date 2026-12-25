import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Columns2,
  ExternalLink,
  Feather,
  Maximize2,
  PanelLeft,
  PanelRight,
  Pin,
  Plus,
  RotateCcw,
  Search,
  Zap,
} from "lucide-react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { NoteActions } from "@/components/note-list/NoteActions";
import { PaneDrawer } from "@/components/common/PaneDrawer";
import { WindowControls } from "@/components/common/WindowControls";
import { workspaceLayout } from "@/lib/workspaceLayout";
import { Sidebar } from "@/components/sidebar/Sidebar";
import { NoteList } from "@/components/note-list/NoteList";
import { InspectorPanel, type CalloutItem } from "@/components/inspector/InspectorPanel";
import { MarkdownEditor, type MarkdownEditorHandle, type ReadingPosition } from "@/components/editor/MarkdownEditor";
import { richFormats } from "@/components/editor/richExtensions";
import { CommandPalette, type CommandActions } from "@/components/command-palette/CommandPalette";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { SettingsModal } from "@/components/settings/SettingsModal";
import { OnboardingDialog } from "@/components/onboarding/OnboardingDialog";
import { ShortcutsModal } from "@/components/shortcuts/ShortcutsModal";
import { NoteSaveStatus } from "@/components/editor-save/NoteSaveStatus";
import { AppUpdateNotice } from "@/components/update/AppUpdateNotice";
import { ThemeAtmosphere } from "@/components/appearance/ThemeAtmosphere";
import { oppositeColorScheme } from "@/lib/appearance";
import { useAppUpdate } from "@/components/update/useAppUpdate";
import { useUpdateParticipation } from "@/components/update/useUpdateParticipation";
import { isDismissKey } from "@/lib/dismissShortcut";
import { errorReason, NOTE_EDIT_CONFLICT } from "@/lib/noteSave";
import { api, currentWindowLabel, disposeTauriListeners, isTauriRuntime } from "@/lib/tauri";
import { formatAccelerator, formatDateTime, isMac } from "@/lib/platform";
import { useNotesStore, type Filters } from "@/stores/useNotesStore";
import { useSettingsStore } from "@/stores/useSettingsStore";
import { useWorkspacePrefsStore } from "@/stores/useWorkspacePrefsStore";
import { translate } from "@/i18n";
import type { SavedFilter } from "@/types";

interface HistoryEntry {
  id: string;
  title: string;
  updatedAt?: number;
  filters: Filters;
  position?: ReadingPosition;
  top: number;
  anchor?: string;
  offset?: number;
  loaded?: number;
}

export function MainWindow() {
  const {
    settings,
    appInfo,
    loaded: settingsLoaded,
    loadSettings,
    patchSettings,
    toggleLeftSidebar: toggleLeftPreference,
    toggleListPane: toggleListPreference,
    toggleRightSidebar,
    toggleFocusMode,
    focusModeBackup,
  } = useSettingsStore();

  const {
    notes,
    selectedNoteId,
    days, openFilters,
    hasMore, loadMore, loadingMore, loadingResults, resultsError,
    counts,
    tags,
    view,
    selectedTag,
    sortBy,
    searchQuery,
    editor,
    toastMessage,
    refreshAll,
    refreshSummariesOnly,
    selectNoteAndReveal,
    setView,
    setTagFilter,
    setSortBy,
    setSearchQuery,
    createNewNote,
    togglePin,
    softDelete,
    restoreNote,
    permanentDelete,
    emptyTrash,
    renameTag,
    restoreRevision,
    selectAdjacentNote,
    revisit,
    showToast,
  } = useNotesStore();

  const loadWorkspacePrefs = useWorkspacePrefsStore((s) => s.loadPrefs);
  const foldedHeadings = useWorkspacePrefsStore((s) => s.foldedHeadings);
  const setFoldedHeadings = useWorkspacePrefsStore((s) => s.setFoldedHeadings);

  const language = settings.language;
  const t = useCallback(
    (k: string, vars?: Record<string, string | number>) => translate(language, k, vars),
    [language]
  );

  const [undoDelete, setUndoDelete] = useState<string | null>(null);
  useEffect(() => {
    if (!undoDelete) return;
    const timeout = setTimeout(() => setUndoDelete(null), 6000);
    return () => clearTimeout(timeout);
  }, [undoDelete]);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [confirmState, setConfirmState] = useState<
    | { kind: "emptyTrash" }
    | { kind: "permanentDelete"; noteId: string; title: string }
    | null
  >(null);
  const [leftWidth, setLeftWidth] = useState(192);
  const [listWidth, setListWidth] = useState(280);
  const [draggingPane, setDraggingPane] = useState<"left" | "list" | null>(null);
  const [callouts, setCallouts] = useState<CalloutItem[]>([]);
  const [backlinksNonce, setBacklinksNonce] = useState(0);
  const historyRef = useRef({ before: [] as HistoryEntry[], after: [] as HistoryEntry[], traveling: false });
  const [historyAvail, setHistoryAvail] = useState({ back: false, forward: false });
  const [recentNotes, setRecentNotes] = useState<HistoryEntry[]>([]);
  const currentEntryRef = useRef<HistoryEntry | null>(null);
  const leftWidthRef = useRef(leftWidth);
  const listWidthRef = useRef(listWidth);
  leftWidthRef.current = leftWidth;
  listWidthRef.current = listWidth;

  useEffect(() => {
    if (!settingsLoaded) return;
    if (settings.leftSidebarWidth >= 176 && settings.leftSidebarWidth <= 290) {
      setLeftWidth(settings.leftSidebarWidth);
    }
    if (settings.listPaneWidth >= 228 && settings.listPaneWidth <= 390) {
      setListWidth(settings.listPaneWidth);
    }
  }, [settingsLoaded]);

  const [windowWidth, setWindowWidth] = useState(window.innerWidth);
  const [drawer, setDrawer] = useState<"left" | "list" | null>(null);
  const layout = workspaceLayout(windowWidth, leftWidth, listWidth, settings.leftSidebarOpen, settings.listPaneOpen, settings.rightSidebarOpen);
  useEffect(() => {
    const resize = () => setWindowWidth(window.innerWidth);
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);
  useEffect(() => {
    if ((drawer === "left" && layout.leftDocked) || (drawer === "list" && layout.listDocked)) setDrawer(null);
  }, [drawer, layout.leftDocked, layout.listDocked]);
  const toggleLeftSidebar = useCallback(() => {
    if (layout.leftDocked) toggleLeftPreference();
    else setDrawer("left");
  }, [layout.leftDocked, toggleLeftPreference]);
  const toggleListPane = useCallback(() => {
    if (layout.listDocked) toggleListPreference();
    else setDrawer("list");
  }, [layout.listDocked, toggleListPreference]);

  const replayOnboarding = async () => {
    if (isTauriRuntime()) await api.setOnboardingPending(true);
    setDrawer(null);
    setSettingsOpen(false);
    setOnboardingOpen(true);
  };

  const completeOnboarding = async () => {
    if (isTauriRuntime()) await api.setOnboardingPending(false);
    setOnboardingOpen(false);
    setDismissed(true);
  };

  const startResize = useCallback(
    (pane: "left" | "list", startX: number) => {
      const originWidth = pane === "left" ? layout.leftWidth : layout.listWidth;
      setDraggingPane(pane);

      const onPointerMove = (e: PointerEvent) => {
        const delta = e.clientX - startX;
        if (pane === "left") {
          setLeftWidth(Math.max(176, Math.min(layout.maxLeft, originWidth + delta)));
        } else {
          setListWidth(Math.max(228, Math.min(layout.maxList, originWidth + delta)));
        }
      };

      const onPointerUp = () => {
        setDraggingPane(null);
        window.removeEventListener("pointermove", onPointerMove);
        window.removeEventListener("pointerup", onPointerUp);
        window.removeEventListener("pointercancel", onPointerUp);
        if (pane === "left") {
          void patchSettings({ leftSidebarWidth: Math.round(leftWidthRef.current) });
        } else {
          void patchSettings({ listPaneWidth: Math.round(listWidthRef.current) });
        }
      };

      window.addEventListener("pointermove", onPointerMove);
      window.addEventListener("pointerup", onPointerUp);
      window.addEventListener("pointercancel", onPointerUp);
    },
    [layout.leftWidth, layout.listWidth, layout.maxLeft, layout.maxList]
  );

  const editorRef = useRef<MarkdownEditorHandle | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const saveState = useSyncExternalStore(editor.subscribe, editor.getVisibleSnapshot);
  const { note: activeNote, editorVersion } = saveState;
  useEffect(() => editor.watchPendingWork(() => editorRef.current?.hasPendingUpdateWork() ?? false), [editor]);
  const update = useAppUpdate();
  const isUpdateFrozen = useUpdateParticipation({
    hasPendingWork: () => editorRef.current?.hasPendingUpdateWork() ?? false,
    flush: async () => await editor.flush() && editor.cleanCheckpoint() !== null,
  });

  const runAction = useCallback(async (action: () => Promise<unknown>) => {
    if (isUpdateFrozen()) return;
    if (editorRef.current?.hasPendingUpdateWork()) {
      showToast(t("editor.pending"));
      return;
    }
    try {
      await action();
    } catch (error) {
      showToast(t("editor.actionFailed", { reason: errorReason(error) }));
    }
  }, [isUpdateFrozen, showToast, t]);

  const openNote = useCallback((id: string, query = "", task?: {ordinal: number; count: number; hash: string}) => {
    void runAction(async () => {
      if (!await selectNoteAndReveal(id)) { showToast(t("editor.noteUnavailable")); return; }
      requestAnimationFrame(() => {
        const note = editor.getSnapshot().note;
        if (note?.id !== id) return;
        if (task) {
          if (note.contentHash !== task.hash || !editorRef.current?.task(task.ordinal, task.count)) {
            showToast(t("desk.changed"));
          }
        } else if (query.trim()) editorRef.current?.find(query.trim());
      });
    });
  }, [editor, runAction, selectNoteAndReveal, showToast, t]);

  const afterSave = useCallback((action: () => Promise<unknown>) =>
    runAction(() => editor.runAfterSave(() => isUpdateFrozen() ? undefined : action())), [editor, isUpdateFrozen, runAction]);

  useEffect(() => {
    void loadSettings().catch((error) => console.error("Failed to initialize settings:", error));
    void loadWorkspacePrefs().catch((error) => console.error("Failed to initialize workspace prefs:", error));
    void refreshAll();
  }, [loadSettings, loadWorkspacePrefs, refreshAll]);

  useEffect(() => {
    currentEntryRef.current = activeNote
      ? {
          id: activeNote.id,
          title: activeNote.title,
          updatedAt: activeNote.updatedAt,
          filters: { days, view, selectedTag, sortBy, searchQuery },
          top: 0,
        }
      : null;
  });

  useEffect(() => {
    return useNotesStore.subscribe((next, prior) => {
      if (next.selectedNoteId === prior.selectedNoteId) return;
      const base = currentEntryRef.current;
      if (!base) return;
      const list = document.querySelector("[data-note-scroll]");
      const top = list?.getBoundingClientRect().top ?? 0;
      const anchor = list
        ? Array.from(list.querySelectorAll(".note-row")).find((row) => row.getBoundingClientRect().bottom > top)
        : null;
      const snapshot: HistoryEntry = {
        ...base,
        position: editorRef.current?.position(),
        top: list?.scrollTop ?? 0,
        anchor: anchor?.id.slice(5),
        offset: anchor ? anchor.getBoundingClientRect().top - top : 0,
        loaded: list?.childElementCount,
      };
      const h = historyRef.current;
      if (!h.traveling) {
        h.before = [...h.before.slice(-49), snapshot];
        h.after = [];
        setHistoryAvail({ back: h.before.length > 0, forward: false });
      }
      setRecentNotes((rows) => [snapshot, ...rows.filter((r) => r.id !== snapshot.id)].slice(0, 20));
    });
  }, []);

  const travelHistory = useCallback(
    (entry: HistoryEntry | undefined, direction?: "before" | "after") => {
      if (!entry) return;
      void runAction(async () => {
        const h = historyRef.current;
        if (h.traveling) return;
        const base = currentEntryRef.current;
        const list = document.querySelector("[data-note-scroll]");
        const top = list?.getBoundingClientRect().top ?? 0;
        const anchor = list
          ? Array.from(list.querySelectorAll(".note-row")).find((row) => row.getBoundingClientRect().bottom > top)
          : null;
        const departing: HistoryEntry | null = base
          ? {
              ...base,
              position: editorRef.current?.position(),
              top: list?.scrollTop ?? 0,
              anchor: anchor?.id.slice(5),
              offset: anchor ? anchor.getBoundingClientRect().top - top : 0,
              loaded: list?.childElementCount,
            }
          : null;
        h.traveling = Boolean(direction);
        try {
          if (!(await revisit(entry.id, entry.filters, entry.anchor, entry.loaded))) {
            showToast(t("editor.noteUnavailable"));
            return;
          }
          if (direction) {
            h[direction].pop();
            if (departing) h[direction === "before" ? "after" : "before"].push(departing);
          }
          requestAnimationFrame(() => {
            if (useNotesStore.getState().selectedNoteId !== entry.id) return;
            if (entry.position) editorRef.current?.restore(entry.position);
            const scroller = document.querySelector("[data-note-scroll]");
            if (scroller) {
              scroller.scrollTop = entry.top;
              const el = entry.anchor && document.getElementById("note-" + entry.anchor);
              if (el) scroller.scrollTop += el.getBoundingClientRect().top - scroller.getBoundingClientRect().top - (entry.offset ?? 0);
            }
          });
        } finally {
          h.traveling = false;
          setHistoryAvail({ back: h.before.length > 0, forward: h.after.length > 0 });
        }
      });
    },
    [revisit, runAction, showToast, t],
  );

  useEffect(() => {
    if (!isTauriRuntime()) return;
    const label = currentWindowLabel();
    return disposeTauriListeners(
      api.onNotesChanged((ev) => {
        if (ev.sourceWindow !== label || ev.noteId !== editor.getSnapshot().note?.id) {
          setBacklinksNonce((n) => n + 1);
        }
        if (ev.sourceWindow === label) return;
        void refreshAll();
      }),
      api.onWorkspacePrefsChanged(() => {
        void loadWorkspacePrefs();
      }),
      api.onExitBlocked(() => showToast(t("editor.exitBlocked"))),
      api.onSelectNote((id) => void runAction(async () => {
        if (!(await selectNoteAndReveal(id))) {
          showToast(t("quick.revealFailed"));
          return;
        }
        requestAnimationFrame(() => {
          if (editor.getSnapshot().note?.id === id) editorRef.current?.focus("end");
        });
      })),
    );
  }, [refreshAll, runAction, selectNoteAndReveal, editor, showToast, t]);

  const handleEditorChange = useCallback((md: () => string) => {
    editor.edit(editorVersion, md);
  }, [editor, editorVersion]);

  const exportMarkdown = useCallback(async (noteId?: string) => {
    if (!isTauriRuntime()) return;
    try {
      const dest = await editor.runAfterSave(async () => {
        if (!noteId) return api.pickSaveZipPath();
        const target = await api.getNote(noteId);
        const safeName = (target.title || "note").replace(/[/\\:*?"<>|]/g, "-");
        return api.pickSaveMarkdownPath(safeName);
      });
      if (!dest) return;
      const result = await editor.runAfterSave(() =>
        noteId ? api.exportNoteMarkdown(noteId, dest) : api.exportAllMarkdownZip(dest));
      if (result) showToast(t("settings.exportSuccess", { count: result.noteCount, assets: result.attachmentCount }));
    } catch (error) {
      const reason = errorReason(error);
      const message = t("settings.exportFailed", { reason });
      showToast(message === "settings.exportFailed" ? reason : message);
    }
  }, [editor, showToast, t]);

  const handleCreateNote = useCallback(() => runAction(async () => {
    const created = await createNewNote();
    if (created) setTimeout(() => {
      if (editor.getSnapshot().composingNew) editorRef.current?.focus("start");
    }, 40);
  }), [createNewNote, editor, runAction]);

  const moveToTrash = useCallback((id: string) => runAction(async () => {
    if (await softDelete(id)) setUndoDelete(id);
  }), [runAction, softDelete]);

  const handleRequestEmptyTrash = useCallback(() => {
    setConfirmState({ kind: "emptyTrash" });
  }, []);

  const handleRequestPermanentDelete = useCallback(
    (noteId: string) => {
      const found =
        notes.find((n) => n.id === noteId)?.title ||
        (activeNote?.id === noteId ? activeNote.title : "") ||
        t("list.untitled");
      setConfirmState({ kind: "permanentDelete", noteId, title: found });
    },
    [notes, activeNote, t]
  );

  const handleConfirmDestructive = useCallback(async () => {
    const state = confirmState;
    if (!state) return;
    setConfirmState(null);
    await runAction(() => state.kind === "emptyTrash" ? emptyTrash() : permanentDelete(state.noteId));
  }, [confirmState, emptyTrash, permanentDelete, runAction]);

  const handleRestoreRevision = useCallback((revisionId: number) => runAction(async () => {
    if (activeNote && await restoreRevision(activeNote.id, revisionId)) showToast(t("inspector.restoredToast"));
  }), [activeNote, restoreRevision, runAction, showToast, t]);

  useEffect(() => {
    if (!focusModeBackup) return;
    const exitFocus = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || !isDismissKey(e, isMac()) || document.querySelector("dialog[open]")) return;
      if (e.target instanceof Element && e.target.closest('input, textarea, [popover], [role="menu"], [role="combobox"][aria-expanded="true"]')) return;
      if (editorRef.current?.hasPendingUpdateWork()) return;
      e.preventDefault();
      e.stopPropagation();
      toggleFocusMode();
    };
    document.addEventListener("keydown", exitFocus, true);
    return () => document.removeEventListener("keydown", exitFocus, true);
  }, [focusModeBackup, toggleFocusMode]);

  // Full keyboard-first shortcut bindings (Blueprint 2.5)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (paletteOpen || settingsOpen || shortcutsOpen || onboardingOpen || drawer || confirmState ||
          e.defaultPrevented || e.isComposing || e.getModifierState("AltGraph") ||
          document.querySelector("dialog[open]") || (e.target instanceof Element && e.target.closest('dialog, [role="combobox"][aria-expanded="true"]'))) return;
      const mod = isMac() ? e.metaKey : e.ctrlKey;
      const key = e.altKey && /^Key[BP]$/.test(e.code) ? e.code.slice(3).toLowerCase() : e.key.toLowerCase();

      if (mod && e.shiftKey && !e.altKey && key === "f" && editorRef.current) {
        e.preventDefault();
        editorRef.current.find();
        return;
      }
      // Command Palette: Cmd/Ctrl + K
      if (mod && !e.shiftKey && !e.altKey && key === "k") {
        e.preventDefault();
        setPaletteOpen((v) => !v);
        return;
      }

      // Settings: Cmd/Ctrl + ,
      if (mod && !e.shiftKey && !e.altKey && e.key === ",") {
        e.preventDefault();
        setSettingsOpen((v) => !v);
        return;
      }

      // Shortcuts Cheat Sheet: Cmd/Ctrl + /
      if (mod && !e.shiftKey && !e.altKey && e.key === "/") {
        e.preventDefault();
        setShortcutsOpen((v) => !v);
        return;
      }

      // Left Sidebar Toggle: Cmd/Ctrl + B
      if (mod && !e.shiftKey && !e.altKey && key === "b") {
        e.preventDefault();
        toggleLeftSidebar();
        return;
      }

      // Right Inspector Toggle: Opt+Cmd+B / Ctrl+Alt+B
      if (mod && e.altKey && !e.shiftKey && key === "b") {
        e.preventDefault();
        toggleRightSidebar();
        return;
      }

      // Note List Toggle: Cmd/Ctrl + Shift + L
      if (mod && e.shiftKey && !e.altKey && key === "l") {
        e.preventDefault();
        toggleListPane();
        return;
      }

      // Focus Mode (Zen): Cmd/Ctrl + \
      if (mod && !e.shiftKey && !e.altKey && e.key === "\\") {
        e.preventDefault();
        toggleFocusMode();
        return;
      }

      // Hide window to tray: Cmd/Ctrl + W
      if (mod && !e.shiftKey && !e.altKey && key === "w") {
        if (isTauriRuntime()) {
          e.preventDefault();
          void afterSave(api.toggleMainWindow);
        }
        return;
      }

      // New Note: Cmd/Ctrl + N
      if (mod && !e.shiftKey && !e.altKey && key === "n") {
        e.preventDefault();
        void handleCreateNote();
        return;
      }

      // Focus Search: Cmd/Ctrl + F
      if (mod && !e.shiftKey && !e.altKey && key === "f") {
        e.preventDefault();
        if (!layout.listDocked || !settings.listPaneOpen) toggleListPane();
        requestAnimationFrame(() => {
          searchInputRef.current?.focus();
          searchInputRef.current?.select();
        });
        return;
      }

      // Pin to Top: Cmd/Ctrl + Shift + P
      if (mod && e.shiftKey && !e.altKey && key === "p" && activeNote && !activeNote.deletedAt) {
        e.preventDefault();
        void runAction(() => togglePin(activeNote.id));
        return;
      }

      // Pin to Desktop: Opt+Cmd+P / Ctrl+Alt+P
      if (mod && e.altKey && !e.shiftKey && key === "p" && activeNote && !activeNote.deletedAt) {
        e.preventDefault();
        if (isTauriRuntime()) {
          void afterSave(() => api.openPinnedNote(activeNote.id));
        }
        return;
      }

      // Export current note: Cmd/Ctrl + Shift + E
      if (mod && e.shiftKey && !e.altKey && key === "e" && activeNote) {
        e.preventDefault();
        void exportMarkdown(activeNote.id);
        return;
      }

      // Soft delete: Cmd/Ctrl + Backspace / Delete (only when not focused inside an input/editor or with Shift)
      if (
        mod &&
        !e.altKey &&
        (e.key === "Backspace" || e.key === "Delete") &&
        activeNote &&
        !activeNote.deletedAt
      ) {
        const tag = (document.activeElement?.tagName || "").toLowerCase();
        const inEditor = Boolean(document.activeElement?.closest(".ProseMirror"));
        if (tag !== "input" && tag !== "textarea" && !inEditor) {
          e.preventDefault();
          void moveToTrash(activeNote.id);
          return;
        }
      }

      // Adjacent note navigation: Alt + Up / Down
      if (e.altKey && !mod && !e.shiftKey && e.key === "ArrowUp") {
        e.preventDefault();
        void runAction(() => selectAdjacentNote(-1));
        return;
      }
      if (e.altKey && !mod && !e.shiftKey && e.key === "ArrowDown") {
        e.preventDefault();
        void runAction(() => selectAdjacentNote(1));
        return;
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    activeNote,
    afterSave,
    exportMarkdown,
    handleCreateNote,
    onboardingOpen, settingsOpen, shortcutsOpen, paletteOpen, drawer, confirmState,
    runAction,
    selectAdjacentNote,
    settings.listPaneOpen, layout.listDocked,
    moveToTrash,
    toggleFocusMode,
    toggleLeftSidebar,
    toggleListPane,
    togglePin,
    toggleRightSidebar,
  ]);

  const commandActions: CommandActions = useMemo(
    () => ({
      newNote: () => void handleCreateNote(),
      find: () => requestAnimationFrame(() => editorRef.current?.find()),
      toggleLeft: toggleLeftSidebar,
      toggleRight: toggleRightSidebar,
      toggleList: toggleListPane,
      toggleFocus: toggleFocusMode,
      toggleTheme: () => {
        const systemIsDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
        void patchSettings({ theme: oppositeColorScheme(settings.theme, systemIsDark) });
      },
      toggleLang: () =>
        void patchSettings({ language: settings.language === "zh-CN" ? "en-US" : "zh-CN" }),
      openSettings: () => setSettingsOpen(true),
      openShortcuts: () => setShortcutsOpen(true),
      exportAllZip: () => void exportMarkdown(),
    }),
    [
      handleCreateNote,
      exportMarkdown,
      patchSettings,
      settings.language,
      settings.theme,
      toggleFocusMode,
      toggleLeftSidebar,
      toggleListPane,
      toggleRightSidebar,
    ]
  );

  const sidebar = (
    <Sidebar
      width={drawer === "left" ? 240 : layout.leftWidth}
      version={appInfo?.version}
      counts={counts}
      tags={tags}
      activeView={view}
      activeDays={days}
      activeSortBy={sortBy}
      activeSearchQuery={searchQuery}
      selectedTag={selectedTag}
      language={language}
      onSelectView={(v) => { setDrawer(null); void runAction(() => setView(v)); }}
      onSelectTag={(tag) => { setDrawer(null); void runAction(() => setTagFilter(tag)); }}
      onCreateNoteWithTag={(tag) => {
        setDrawer(null);
        void runAction(async () => {
          const created = await createNewNote(tag);
          if (created) setTimeout(() => {
            if (editor.getSnapshot().composingNew) editorRef.current?.focus("start");
          }, 40);
        });
      }}
      onApplySavedFilter={(filter: SavedFilter) => {
        setDrawer(null);
        void runAction(() =>
          openFilters({
            view: filter.view,
            selectedTag: filter.selectedTag,
            sortBy: filter.sortBy,
            searchQuery: filter.searchQuery,
            days: filter.days,
          }),
        );
      }}
      onRenameTag={(oldName, newName) => void runAction(() => renameTag(oldName, newName))}
      theme={settings.theme}
      themeMotion={settings.themeMotion}
      onThemeChange={(theme) => patchSettings({ theme })}
      onThemeMotionChange={(themeMotion) => patchSettings({ themeMotion })}
      onOpenSettings={() => { setDrawer(null); setSettingsOpen(true); }}
      onOpenShortcuts={() => { setDrawer(null); setShortcutsOpen(true); }}
    />
  );
  const noteList = (
    <NoteList
      ref={searchInputRef}
      width={drawer === "list" ? 304 : layout.listWidth}
      hasMore={hasMore}
      loadingMore={loadingMore}
      loadingResults={loadingResults}
      resultsError={resultsError}
      onLoadMore={() => void loadMore()}
      onRetry={() => void refreshSummariesOnly()}
      notes={notes}
      selectedNoteId={selectedNoteId}
      view={view}
      selectedTag={selectedTag}
      sortBy={sortBy}
      searchQuery={searchQuery}
      language={language}
      onSelectNote={(id, query, task) => { setDrawer(null); openNote(id, query ?? searchQuery, task); }}
      onSelectTag={(tag) => { setDrawer(null); void runAction(() => setTagFilter(tag)); }}
      onChangeSort={(sort) => void setSortBy(sort)}
      onChangeSearch={(query) => void setSearchQuery(query)}
      onLeaveSearch={() => {
        setDrawer(null);
        searchInputRef.current?.blur();
        requestAnimationFrame(() => editorRef.current?.focus());
      }}
      onTogglePin={(id) => void runAction(() => togglePin(id))}
      onPinToDesktop={(id) => isTauriRuntime() && void afterSave(() => api.openPinnedNote(id))}
      onExportNote={(id) => void exportMarkdown(id)}
      onSoftDelete={(id) => void moveToTrash(id)}
      onRestore={(id) => void runAction(() => restoreNote(id))}
      onPermanentDelete={handleRequestPermanentDelete}
      onEmptyTrash={handleRequestEmptyTrash}
      onToggleOpenTask={async (noteId, ordinal, openCount, hash) => {
        await afterSave(async () => {
          try {
            await api.toggleOpenTask(noteId, ordinal, openCount, hash);
            showToast(t("list.taskChecked"));
            await refreshAll();
          } catch (error) {
            if (errorReason(error) === NOTE_EDIT_CONFLICT) {
              showToast(t("list.taskConflict"));
              await refreshAll();
            } else {
              throw error;
            }
          }
        });
      }}
    />
  );
  const inspector = (
    <InspectorPanel
      note={activeNote}
      language={language}
      callouts={callouts}
      refreshNonce={backlinksNonce}
      onJumpToHeading={(idx) => { setDrawer(null); editorRef.current?.scrollToHeading(idx); }}
      onJumpToPos={(pos) => { setDrawer(null); editorRef.current?.jump(pos); }}
      onOpenNote={(id) => { setDrawer(null); openNote(id); }}
      onRestoreRevision={(revId) => void handleRestoreRevision(revId)}
      onSelectTag={(tag) => { setDrawer(null); void runAction(() => setTagFilter(tag)); }}
    />
  );
  const mac = isMac();
  const isZen =
    !settings.leftSidebarOpen && !settings.listPaneOpen && !settings.rightSidebarOpen;

  return (
    <div
      className="flex h-full w-full flex-col overflow-hidden"
      style={{ background: "var(--bg-canvas)" }}
    >
      {/* Top Native-Integrated Title Bar */}
      <header
        data-tauri-drag-region
        onDoubleClick={(e) => {
          if (!mac && isTauriRuntime() && e.target === e.currentTarget) {
            void getCurrentWindow().toggleMaximize();
          }
        }}
        className="workspace-header drag-region flex h-[52px] shrink-0 items-center justify-between border-b select-none"
        style={{
          background: "var(--bg-titlebar)",
          borderColor: "var(--border-subtle)",
          paddingLeft: mac ? "78px" : "12px",
          paddingRight: mac ? "12px" : "0px",
        }}
      >
        {/* Left: Brand + Left Sidebar & List Pane Toggles */}
        <div className="no-drag flex items-center gap-1">
          <button
            type="button"
            onClick={toggleLeftSidebar}
            data-shortcut={formatAccelerator("CmdOrCtrl+B")}
            aria-label={t(layout.leftWidth ? "tips.hideLeft" : "tips.showLeft")}
            className="flex h-7 w-7 items-center justify-center rounded-lg transition-colors hover:bg-[var(--bg-hover)]"
            style={{
              color: layout.leftWidth || drawer === "left" ? "var(--text-primary)" : "var(--text-muted)",
            }}
          >
            <PanelLeft size={15} />
          </button>

          <button
            type="button"
            onClick={toggleListPane}
            data-shortcut={formatAccelerator("CmdOrCtrl+Shift+L")}
            aria-label={t(layout.listWidth ? "tips.hideList" : "tips.showList")}
            className="flex h-7 w-7 items-center justify-center rounded-lg transition-colors hover:bg-[var(--bg-hover)]"
            style={{
              color: layout.listWidth ? "var(--text-primary)" : "var(--text-muted)",
            }}
          >
            <Columns2 size={14} />
          </button>

          <button
            type="button"
            disabled={!historyAvail.back}
            onClick={() => travelHistory(historyRef.current.before.at(-1), "before")}
            aria-label={t("desk.back")}
            data-tooltip={t("desk.back")}
            className="flex h-7 w-7 items-center justify-center rounded-lg transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-35 disabled:hover:bg-transparent"
            style={{ color: "var(--text-secondary)" }}
          >
            <ArrowLeft size={14} />
          </button>
          <button
            type="button"
            disabled={!historyAvail.forward}
            onClick={() => travelHistory(historyRef.current.after.at(-1), "after")}
            aria-label={t("desk.forward")}
            data-tooltip={t("desk.forward")}
            className="flex h-7 w-7 items-center justify-center rounded-lg transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-35 disabled:hover:bg-transparent"
            style={{ color: "var(--text-secondary)" }}
          >
            <ArrowRight size={14} />
          </button>
          <span className="workspace-brand ml-1 flex items-center gap-1.5 text-[16px] font-semibold tracking-tight">
            <span
              className="flex h-5 w-5 items-center justify-center rounded-md"
              style={{ background: "var(--accent-soft)", color: "var(--accent)" }}
            >
              <Feather size={17} />
            </span>
            <span style={{ color: "var(--text-primary)" }}>Fleeting</span>
          </span>
        </div>

        {/* Center: Command Palette Quick Trigger */}
        <button
          type="button"
          onClick={() => setPaletteOpen(true)}
          data-tooltip={t("command.placeholder")}
          data-shortcut={formatAccelerator("CmdOrCtrl+K")}
          className="no-drag flex h-8 w-[340px] min-w-0 max-w-[30vw] items-center justify-between rounded-lg border px-2.5 text-[12px] transition-colors hover:border-[var(--border-strong)]"
          style={{
            background: "var(--bg-elevated)",
            borderColor: "var(--border-subtle)",
            color: "var(--text-muted)",
          }}
        >
          <span className="flex items-center gap-1.5 truncate">
            <Search size={12} />
            <span className="truncate">{t("list.commandTrigger")}</span>
          </span>
          <span className="kbd-pill">{formatAccelerator("CmdOrCtrl+K")}</span>
        </button>

        {/* Right: Quick Capture, New Note, Focus, Right Inspector, Settings */}
        <div className="no-drag flex items-center gap-1">
          <button
            type="button"
            onClick={() => isTauriRuntime() && void api.toggleQuickCapture()}
            data-shortcut={formatAccelerator(settings.quickCaptureShortcut)}
            aria-label={t("quick.title")}
            className="flex h-8 items-center justify-center gap-1.5 rounded-lg bg-[var(--accent)] px-3 text-[13px] font-medium text-[var(--on-accent)]"
          >
            <Zap size={16} />{t("quick.short")}
          </button>

          <button
            type="button"
            onClick={() => void handleCreateNote()}
            data-shortcut={formatAccelerator("CmdOrCtrl+N")}
            aria-label={t("sidebar.newNote")}
            className="inline-flex size-8 items-center justify-center rounded-lg hover:bg-[var(--bg-hover)]"
          >
            <Plus size={18} />
          </button>

          <button
            type="button"
            onClick={toggleFocusMode}
            data-shortcut={formatAccelerator("CmdOrCtrl+\\")}
            aria-label={t(isZen ? "tips.exitFocus" : "tips.focus")}
            className="flex h-7 w-7 items-center justify-center rounded-lg transition-colors hover:bg-[var(--bg-hover)]"
            style={{ color: isZen ? "var(--accent)" : "var(--text-secondary)" }}
          >
            <Maximize2 size={14} />
          </button>

          <button
            type="button"
            onClick={toggleRightSidebar}
            data-shortcut={formatAccelerator("Alt+CmdOrCtrl+B")}
            aria-label={t(settings.rightSidebarOpen ? "tips.hideInfo" : "tips.showInfo")}
            aria-expanded={settings.rightSidebarOpen}
            aria-controls={settings.rightSidebarOpen ? "note-inspector" : undefined}
            className="flex h-7 w-7 items-center justify-center rounded-lg transition-colors hover:bg-[var(--bg-hover)]"
            style={{
              color: settings.rightSidebarOpen ? "var(--accent)" : "var(--text-secondary)",
              background: settings.rightSidebarOpen ? "var(--accent-soft)" : undefined,
            }}
          >
            <PanelRight size={15} />
          </button>

          {!mac && <WindowControls t={t} />}
        </div>
      </header>

      {appInfo?.needsOnboarding && !dismissed && !onboardingOpen && (
        <div className="flex items-center justify-center gap-3 bg-[var(--accent-soft)] px-4 py-1 text-[13px]">
          <span>{t("onboarding.inline", { shortcut: formatAccelerator(settings.quickCaptureShortcut) })}</span>
          <button type="button" className="underline" onClick={() => setOnboardingOpen(true)}>{t("onboarding.guide")}</button>
          <button type="button" className="p-1" onClick={() => void runAction(completeOnboarding)}>{t("common.close")}</button>
        </div>
      )}
      <AppUpdateNotice update={update} t={t} />

      {/* Main Three-Pane + Collapsible Right Inspector Workspace */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div
          className="pane-shell"
          data-dragging={draggingPane === "left"}
          style={{ width: layout.leftWidth > 0 ? layout.leftWidth : 0, opacity: layout.leftWidth > 0 ? 1 : 0 }}
          aria-hidden={layout.leftWidth === 0}
        >
          {layout.leftWidth > 0 && sidebar}
        </div>
        {layout.leftWidth > 0 && (
          <div
            className="pane-resizer"
            data-tooltip={t("tips.resize")}
            role="separator" aria-orientation="vertical" aria-label={t("sidebar.views")}
            tabIndex={0} aria-valuemin={176} aria-valuemax={layout.maxLeft} aria-valuenow={layout.leftWidth}
            onDoubleClick={() => {
              setLeftWidth(192);
              void patchSettings({ leftSidebarWidth: 192 });
            }}
            onKeyDown={(e) => {
              if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
              e.preventDefault();
              const next = Math.max(176, Math.min(layout.maxLeft, layout.leftWidth + (e.key === "ArrowLeft" ? -8 : 8)));
              setLeftWidth(next);
              void patchSettings({ leftSidebarWidth: next });
            }}
            data-dragging={draggingPane === "left"}
            onPointerDown={(e) => {
              e.preventDefault();
              startResize("left", e.clientX);
            }}
          />
        )}

        <div
          className="pane-shell"
          data-dragging={draggingPane === "list"}
          style={{ width: layout.listWidth > 0 ? layout.listWidth : 0, opacity: layout.listWidth > 0 ? 1 : 0 }}
          aria-hidden={layout.listWidth === 0}
        >
          {layout.listWidth > 0 && noteList}
        </div>
        {layout.listWidth > 0 && (
          <div
            className="pane-resizer"
            data-tooltip={t("tips.resize")}
            role="separator" aria-orientation="vertical" aria-label={t("list.width")}
            tabIndex={0} aria-valuemin={228} aria-valuemax={layout.maxList} aria-valuenow={layout.listWidth}
            onDoubleClick={() => {
              setListWidth(280);
              void patchSettings({ listPaneWidth: 280 });
            }}
            onKeyDown={(e) => {
              if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
              e.preventDefault();
              const next = Math.max(228, Math.min(layout.maxList, layout.listWidth + (e.key === "ArrowLeft" ? -8 : 8)));
              setListWidth(next);
              void patchSettings({ listPaneWidth: next });
            }}
            data-dragging={draggingPane === "list"}
            onPointerDown={(e) => {
              e.preventDefault();
              startResize("list", e.clientX);
            }}
          />
        )}

        {/* Center Editor Canvas */}
        <main className="flex min-w-0 flex-1 flex-col" style={{ background: "var(--bg-canvas)" }}>
          <ThemeAtmosphere />
          {!!days && <button type="button" className="bg-[var(--accent-soft)] p-1 text-xs text-[var(--accent)]"
            onClick={() => void runAction(() => openFilters({ days: 0, sortBy, searchQuery, selectedTag, view }))}>
            {t("desk.days" + days)} · {t("list.clear")} ×
          </button>}
          {activeNote && !loadingResults && !hasMore && !notes.some((n) => n.id === activeNote.id) && (
            <button type="button" className="bg-[var(--accent-soft)] px-3 py-2 text-xs text-[var(--accent)]"
              onClick={() => void runAction(() => selectNoteAndReveal(activeNote.id))}>{t("list.outside")}</button>
          )}
          {activeNote || saveState.composingNew ? (
            <>
              {/* Trash notice banner */}
              {activeNote && activeNote.deletedAt !== null && (
                <div
                  className="flex items-center justify-between border-b px-6 py-2 text-[12.5px]"
                  style={{
                    background: "var(--danger-soft)",
                    borderColor: "var(--border-subtle)",
                    color: "var(--danger)",
                  }}
                >
                  <span>{t("editor.trashBanner")}</span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void runAction(() => restoreNote(activeNote.id))}
                      className="inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[12px] font-medium text-[var(--on-accent)]"
                      style={{ background: "var(--accent)" }}
                    >
                      <RotateCcw size={12} />
                      {t("list.restore")}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRequestPermanentDelete(activeNote.id)}
                      className="rounded-md px-2 py-1 text-[12px] font-medium hover:underline"
                    >
                      {t("list.deletePermanently")}
                    </button>
                  </div>
                </div>
              )}

              {activeNote ? <div
                className="flex h-[48px] shrink-0 items-center justify-between px-6 text-[12px]"
                style={{ borderColor: "var(--border-subtle)", color: "var(--text-muted)" }}
              >
                <div className="flex items-center gap-2 truncate">
                  <span>{formatDateTime(activeNote.updatedAt, language)}</span>
                  <span>·</span>
                  <span>
                    {activeNote.wordCount} {t("editor.words")}
                  </span>
                  {activeNote.todoTotal > 0 && (
                    <>
                      <span>·</span>
                      <span>
                        {activeNote.todoDone}/{activeNote.todoTotal} {t("editor.todos")}
                      </span>
                    </>
                  )}
                </div>

                {activeNote.deletedAt === null && (
                  <div className="flex items-center gap-1">
                    <HeaderBtn
                      title={
                        activeNote.isPinned ? t("list.unpinFromTop") : t("list.pinToTop")
                      }
                      shortcut="CmdOrCtrl+Shift+P"
                      hint={activeNote.isPinned ? undefined : t("tips.pinList")}
                      active={activeNote.isPinned}
                      onClick={() => void runAction(() => togglePin(activeNote.id))}
                    >
                      <Pin size={14} />
                    </HeaderBtn>
                    <HeaderBtn
                      title={t("list.pinToDesktop")}
                      shortcut="Alt+CmdOrCtrl+P"
                      hint={t("tips.pinDesktop")}
                      onClick={() =>
                        isTauriRuntime() &&
                        void afterSave(() => api.openPinnedNote(activeNote.id))
                      }
                    >
                      <ExternalLink size={14} />
                    </HeaderBtn>
                    <NoteActions key={activeNote.id} t={t}
                      onExport={() => void exportMarkdown(activeNote.id)}
                      onTrash={() => void moveToTrash(activeNote.id)} />
                  </div>
                )}
              </div> : <div className="flex h-12 items-center px-6 text-[13px] text-[var(--text-muted)]">{t("sidebar.newNote")}</div>}

              {/* Editor Body */}
              <div className="min-h-0 flex-1">
                {settingsLoaded && (
                  <MarkdownEditor
                    ref={editorRef}
                    docKey={String(editorVersion)}
                    noteId={activeNote?.id ?? null}
                    initialFoldedHeadings={activeNote ? foldedHeadings[activeNote.id] : undefined}
                    onFoldedHeadingsChange={setFoldedHeadings}
                    onAnnotationsChange={setCallouts}
                    richExtensions={richFormats}
                    autoFocus={saveState.composingNew}
                    contentMd={saveState.editorContentMd}
                    placeholder={t("editor.placeholder")}
                    editable={activeNote?.deletedAt == null && saveState.operation !== "restore"}
                    availableTags={tags}
                    language={language}
                    onLink={openNote}
                    onDraft={handleEditorChange}
                    footerRight={(!saveState.composingNew || saveState.phase !== "saved") && <NoteSaveStatus editor={editor} state={saveState} t={t} />}
                  />
                )}
              </div>
            </>
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center px-8 text-center">
              <div
                className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl"
                style={{ background: "var(--accent-soft)", color: "var(--accent)" }}
              >
                <Feather size={22} />
              </div>
              <h2
                className="text-[16px] font-semibold"
                style={{ color: "var(--text-primary)" }}
              >
                {t("editor.noSelectionTitle")}
              </h2>
              <p
                className="mt-1.5 max-w-sm text-[13px] leading-relaxed"
                style={{ color: "var(--text-secondary)" }}
              >
                {t("editor.noSelectionDesc")}
              </p>
              <button
                type="button"
                onClick={() => void handleCreateNote()}
                className="mt-5 inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-[13px] font-medium text-[var(--on-accent)] transition-opacity hover:opacity-92"
                style={{ background: "var(--accent)" }}
              >
                <Plus size={15} />
                {t("sidebar.newNote")}
              </button>
            </div>
          )}
        </main>

        {/* Collapsible Right Inspector (Opt+Cmd+B / Ctrl+Alt+B) */}
        <div
          className="pane-shell"
          style={{ width: settings.rightSidebarOpen ? 264 : 0, opacity: settings.rightSidebarOpen ? 1 : 0 }}
          aria-hidden={!settings.rightSidebarOpen}
        >
          {settings.rightSidebarOpen && inspector}
        </div>
      </div>

      {undoDelete && !toastMessage && (
        <div role="status" className="fixed bottom-14 right-5 z-50 flex items-center gap-4 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-4 py-3 text-sm">
          {t("list.moved")}
          <button type="button" className="font-medium text-[var(--accent)] underline" onClick={() => {
            setUndoDelete(null);
            void runAction(() => restoreNote(undoDelete));
          }}>{t("list.undo")}</button>
        </div>
      )}

      {/* Subtle Floating Toast */}
      {toastMessage && (
        <div
          role="status"
          className="fixed bottom-5 right-5 z-50 max-w-[min(32rem,85vw)] wrap-break-word rounded-xl border px-3.5 py-2 text-[12.5px] font-medium shadow-lg"
          style={{
            background: "var(--bg-elevated)",
            borderColor: "var(--border-strong)",
            color: "var(--text-primary)",
            boxShadow: "var(--shadow-float)",
          }}
        >
          {toastMessage}
        </div>
      )}

      {drawer && (
        <PaneDrawer title={t(drawer === "left" ? "sidebar.views" : "list.title")}
          closeLabel={t("common.close")} onClose={() => setDrawer(null)}>
          {drawer === "left" ? sidebar : noteList}
        </PaneDrawer>
      )}
      {/* Native <dialog> Modals */}
      <CommandPalette
        open={paletteOpen}
        language={language}
        recentNotes={recentNotes}
        onClose={() => setPaletteOpen(false)}
        onSelectNote={openNote}
        actions={commandActions}
      />

      <ConfirmDialog
        open={confirmState !== null}
        destructive
        title={
          confirmState?.kind === "emptyTrash"
            ? t("list.confirmEmptyTrashTitle")
            : t("list.confirmPermanentDeleteTitle")
        }
        message={
          confirmState?.kind === "emptyTrash"
            ? t("list.confirmEmptyTrash")
            : confirmState?.kind === "permanentDelete"
              ? t("list.confirmPermanentDelete", { title: confirmState.title })
              : ""
        }
        confirmLabel={
          confirmState?.kind === "emptyTrash"
            ? t("list.emptyTrashBtn")
            : t("list.deletePermanently")
        }
        cancelLabel={t("common.cancel")}
        onConfirm={() => void handleConfirmDestructive()}
        onCancel={() => setConfirmState(null)}
      />

      <SettingsModal
        update={update}
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        onReplayOnboarding={replayOnboarding}
        onNotesImported={(count) => {
          void refreshAll();
          showToast(t("settings.importSuccess", { count }));
        }}
        onExportSuccess={(msg) => showToast(msg)}
      />

      <ShortcutsModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
      <OnboardingDialog
        open={onboardingOpen}
        settings={settings}
        onAppearanceChange={patchSettings}
        onComplete={completeOnboarding}
      />
    </div>
  );
}

function HeaderBtn({
  title,
  shortcut,
  hint,
  active,
  onClick,
  children,
}: {
  title: string;
  shortcut?: string;
  hint?: string;
  active?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={title}
      data-shortcut={shortcut && formatAccelerator(shortcut)}
      data-hint={hint}
      onClick={onClick}
      className="flex h-7 w-7 items-center justify-center rounded-lg transition-colors hover:bg-[var(--bg-hover)]"
      style={{
        color: active ? "var(--accent)" : "var(--text-secondary)",
      }}
    >
      {children}
    </button>
  );
}
