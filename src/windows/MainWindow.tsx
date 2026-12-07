import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Columns2,
  Download,
  ExternalLink,
  Feather,
  Maximize2,
  PanelLeft,
  PanelRight,
  Pin,
  Plus,
  RotateCcw,
  Search,
  Settings,
  Trash2,
  Zap,
} from "lucide-react";
import { Sidebar } from "@/components/sidebar/Sidebar";
import { NoteList } from "@/components/note-list/NoteList";
import { InspectorPanel } from "@/components/inspector/InspectorPanel";
import { MarkdownEditor, type MarkdownEditorHandle } from "@/components/editor/MarkdownEditor";
import { CommandPalette, type CommandActions } from "@/components/command-palette/CommandPalette";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { SettingsModal } from "@/components/settings/SettingsModal";
import { ShortcutsModal } from "@/components/shortcuts/ShortcutsModal";
import { api, isTauriRuntime } from "@/lib/tauri";
import { formatAccelerator, formatDateTime, isMac } from "@/lib/platform";
import { useNotesStore } from "@/stores/useNotesStore";
import { useSettingsStore } from "@/stores/useSettingsStore";
import { translate } from "@/i18n";

export function MainWindow() {
  const {
    settings,
    appInfo,
    loadSettings,
    applyExternalSettings,
    patchSettings,
    toggleLeftSidebar,
    toggleListPane,
    toggleRightSidebar,
    toggleFocusMode,
  } = useSettingsStore();

  const {
    notes,
    selectedNoteId,
    activeNote,
    revisions,
    counts,
    tags,
    view,
    selectedTag,
    sortBy,
    searchQuery,
    savingState,
    toastMessage,
    refreshAll,
    refreshSummariesOnly,
    selectNote,
    selectNoteAndReveal,
    setView,
    setTagFilter,
    setSortBy,
    setSearchQuery,
    createNewNote,
    saveActiveNoteContent,
    togglePin,
    softDelete,
    restoreNote,
    permanentDelete,
    emptyTrash,
    renameTag,
    restoreRevision,
    selectAdjacentNote,
    showToast,
  } = useNotesStore();

  const language = settings.language;
  const t = useCallback(
    (k: string, vars?: Record<string, string | number>) => translate(language, k, vars),
    [language]
  );

  const [paletteOpen, setPaletteOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [confirmState, setConfirmState] = useState<
    | { kind: "emptyTrash" }
    | { kind: "permanentDelete"; noteId: string; title: string }
    | null
  >(null);
  const [leftWidth, setLeftWidth] = useState(216);
  const [listWidth, setListWidth] = useState(280);
  const [draggingPane, setDraggingPane] = useState<"left" | "list" | null>(null);

  const startResize = useCallback(
    (pane: "left" | "list", startX: number) => {
      const originWidth = pane === "left" ? leftWidth : listWidth;
      setDraggingPane(pane);

      const onPointerMove = (e: PointerEvent) => {
        const delta = e.clientX - startX;
        if (pane === "left") {
          setLeftWidth(Math.max(176, Math.min(290, originWidth + delta)));
        } else {
          setListWidth(Math.max(228, Math.min(390, originWidth + delta)));
        }
      };

      const onPointerUp = () => {
        setDraggingPane(null);
        window.removeEventListener("pointermove", onPointerMove);
        window.removeEventListener("pointerup", onPointerUp);
      };

      window.addEventListener("pointermove", onPointerMove);
      window.addEventListener("pointerup", onPointerUp);
    },
    [leftWidth, listWidth]
  );

  const editorRef = useRef<MarkdownEditorHandle | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const pendingEditRef = useRef<{ noteId: string; contentMd: string } | null>(null);
  const selfSavedNoteIdRef = useRef<{ noteId: string; ts: number } | null>(null);

  const flushPendingSave = useCallback(async () => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const pending = pendingEditRef.current;
    if (!pending) return;
    pendingEditRef.current = null;
    selfSavedNoteIdRef.current = { noteId: pending.noteId, ts: Date.now() };
    await saveActiveNoteContent(pending.noteId, pending.contentMd);
  }, [saveActiveNoteContent]);

  // Initial load
  useEffect(() => {
    void loadSettings().then(() => refreshAll(false));
  }, [loadSettings, refreshAll]);

  // Cross-window live event sync (avoids clobbering active editor during own autosaves)
  useEffect(() => {
    if (!isTauriRuntime()) return;
    let unlistenNotes: (() => void) | undefined;
    let unlistenSettings: (() => void) | undefined;
    let unlistenSelect: (() => void) | undefined;

    void api.onNotesChanged((ev) => {
      const pending = pendingEditRef.current;
      const lastSelf = selfSavedNoteIdRef.current;
      const isSelfUpdate =
        ev.kind === "updated" &&
        ev.noteId !== null &&
        ((pending && pending.noteId === ev.noteId) ||
          (lastSelf && lastSelf.noteId === ev.noteId && Date.now() - lastSelf.ts < 1200));

      if (isSelfUpdate) {
        void refreshSummariesOnly();
      } else {
        void refreshAll(true);
      }
    }).then((fn) => {
      unlistenNotes = fn;
    });

    void api.onSettingsChanged((next) => applyExternalSettings(next)).then((fn) => {
      unlistenSettings = fn;
    });

    void api.onSelectNote((noteId) => {
      void flushPendingSave().then(() => selectNoteAndReveal(noteId));
    }).then((fn) => {
      unlistenSelect = fn;
    });

    return () => {
      unlistenNotes?.();
      unlistenSettings?.();
      unlistenSelect?.();
    };
  }, [refreshAll, refreshSummariesOnly, applyExternalSettings, selectNoteAndReveal, flushPendingSave]);

  // Debounced autosave
  const handleEditorChange = useCallback(
    (md: string) => {
      if (!activeNote || activeNote.deletedAt !== null) return;
      const targetId = activeNote.id;
      pendingEditRef.current = { noteId: targetId, contentMd: md };
      if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = window.setTimeout(() => {
        saveTimerRef.current = null;
        const pending = pendingEditRef.current;
        if (!pending || pending.noteId !== targetId) return;
        pendingEditRef.current = null;
        selfSavedNoteIdRef.current = { noteId: targetId, ts: Date.now() };
        void saveActiveNoteContent(targetId, pending.contentMd);
      }, 320);
    },
    [activeNote, saveActiveNoteContent]
  );

  const handleSelectNote = useCallback(
    async (noteId: string) => {
      await flushPendingSave();
      await selectNote(noteId);
    },
    [flushPendingSave, selectNote]
  );

  const handleExportSingle = useCallback(
    async (noteId: string) => {
      if (!isTauriRuntime()) return;
      await flushPendingSave();
      const target =
        activeNote?.id === noteId ? activeNote : await api.getNote(noteId);
      const safeName = (target.title || "note").replace(/[/\\:*?"<>|]/g, "-");
      const dest = await api.pickSaveMarkdownPath(safeName);
      if (!dest) return;
      const res = await api.exportNoteMarkdown(noteId, dest);
      showToast(
        t("settings.exportSuccess", {
          count: res.noteCount,
          assets: res.attachmentCount,
        })
      );
    },
    [activeNote, flushPendingSave, showToast, t]
  );

  const handleExportAllZip = useCallback(async () => {
    if (!isTauriRuntime()) return;
    await flushPendingSave();
    const dest = await api.pickSaveZipPath();
    if (!dest) return;
    const res = await api.exportAllMarkdownZip(dest);
    showToast(
      t("settings.exportSuccess", {
        count: res.noteCount,
        assets: res.attachmentCount,
      })
    );
  }, [flushPendingSave, showToast, t]);

  const handleCreateNote = useCallback(async () => {
    await flushPendingSave();
    await createNewNote("");
    setTimeout(() => editorRef.current?.focus("start"), 40);
  }, [flushPendingSave, createNewNote]);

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
    if (state.kind === "emptyTrash") {
      await emptyTrash();
    } else {
      await permanentDelete(state.noteId);
    }
  }, [confirmState, emptyTrash, permanentDelete]);

  const handleRestoreRevision = useCallback(
    async (revisionId: number) => {
      if (!activeNote) return;
      await restoreRevision(activeNote.id, revisionId);
      showToast(t("inspector.restoredToast"));
    },
    [activeNote, restoreRevision, showToast, t]
  );

  // Full keyboard-first shortcut bindings (Blueprint 2.5)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      const mod = isMac() ? e.metaKey : e.ctrlKey;
      const key = e.key.toLowerCase();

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
          void api.toggleMainWindow();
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
        if (!settings.listPaneOpen) toggleListPane();
        setTimeout(() => searchInputRef.current?.focus(), 30);
        return;
      }

      // Pin to Top: Cmd/Ctrl + Shift + P
      if (mod && e.shiftKey && !e.altKey && key === "p" && activeNote && !activeNote.deletedAt) {
        e.preventDefault();
        void togglePin(activeNote.id);
        return;
      }

      // Pin to Desktop: Opt+Cmd+P / Ctrl+Alt+P
      if (mod && e.altKey && !e.shiftKey && key === "p" && activeNote && !activeNote.deletedAt) {
        e.preventDefault();
        if (isTauriRuntime()) {
          void flushPendingSave().then(() => api.openPinnedNote(activeNote.id));
        }
        return;
      }

      // Export current note: Cmd/Ctrl + Shift + E
      if (mod && e.shiftKey && !e.altKey && key === "e" && activeNote) {
        e.preventDefault();
        void handleExportSingle(activeNote.id);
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
          void softDelete(activeNote.id);
          return;
        }
      }

      // Adjacent note navigation: Alt + Up / Down
      if (e.altKey && !mod && !e.shiftKey && e.key === "ArrowUp") {
        e.preventDefault();
        void flushPendingSave().then(() => selectAdjacentNote(-1));
        return;
      }
      if (e.altKey && !mod && !e.shiftKey && e.key === "ArrowDown") {
        e.preventDefault();
        void flushPendingSave().then(() => selectAdjacentNote(1));
        return;
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    activeNote,
    flushPendingSave,
    handleCreateNote,
    handleExportSingle,
    selectAdjacentNote,
    settings.listPaneOpen,
    softDelete,
    toggleFocusMode,
    toggleLeftSidebar,
    toggleListPane,
    togglePin,
    toggleRightSidebar,
  ]);

  const commandActions: CommandActions = useMemo(
    () => ({
      newNote: () => void handleCreateNote(),
      toggleLeft: toggleLeftSidebar,
      toggleRight: toggleRightSidebar,
      toggleList: toggleListPane,
      toggleFocus: toggleFocusMode,
      toggleTheme: () => {
        const isDarkNow =
          settings.theme === "dark" ||
          (settings.theme === "system" &&
            window.matchMedia("(prefers-color-scheme: dark)").matches);
        void patchSettings({ theme: isDarkNow ? "light" : "dark" });
      },
      toggleLang: () =>
        void patchSettings({ language: settings.language === "zh-CN" ? "en-US" : "zh-CN" }),
      openSettings: () => setSettingsOpen(true),
      openShortcuts: () => setShortcutsOpen(true),
      exportAllZip: () => void handleExportAllZip(),
    }),
    [
      handleCreateNote,
      handleExportAllZip,
      patchSettings,
      settings.language,
      settings.theme,
      toggleFocusMode,
      toggleLeftSidebar,
      toggleListPane,
      toggleRightSidebar,
    ]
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
        className="drag-region flex h-[44px] shrink-0 items-center justify-between border-b px-3 select-none"
        style={{
          background: "var(--bg-sidebar)",
          borderColor: "var(--border-subtle)",
          paddingLeft: mac ? "78px" : "12px",
        }}
      >
        {/* Left: Brand + Left Sidebar & List Pane Toggles */}
        <div className="no-drag flex items-center gap-1">
          <button
            type="button"
            onClick={toggleLeftSidebar}
            title={`${t("command.actionToggleLeft")} (${formatAccelerator("CmdOrCtrl+B")})`}
            aria-label={t("command.actionToggleLeft")}
            className="flex h-7 w-7 items-center justify-center rounded-lg transition-colors hover:bg-[var(--bg-hover)]"
            style={{
              color: settings.leftSidebarOpen ? "var(--text-primary)" : "var(--text-muted)",
            }}
          >
            <PanelLeft size={15} />
          </button>

          <button
            type="button"
            onClick={toggleListPane}
            title={`${t("command.actionToggleList")} (${formatAccelerator("CmdOrCtrl+Shift+L")})`}
            aria-label={t("command.actionToggleList")}
            className="flex h-7 w-7 items-center justify-center rounded-lg transition-colors hover:bg-[var(--bg-hover)]"
            style={{
              color: settings.listPaneOpen ? "var(--text-primary)" : "var(--text-muted)",
            }}
          >
            <Columns2 size={14} />
          </button>

          <span className="ml-1 flex items-center gap-1.5 text-[13px] font-semibold tracking-tight">
            <span
              className="flex h-5 w-5 items-center justify-center rounded-md"
              style={{ background: "var(--accent-soft)", color: "var(--accent)" }}
            >
              <Feather size={12} />
            </span>
            <span style={{ color: "var(--text-primary)" }}>Fleeting</span>
          </span>
        </div>

        {/* Center: Command Palette Quick Trigger */}
        <button
          type="button"
          onClick={() => setPaletteOpen(true)}
          className="no-drag flex h-7 w-[280px] max-w-[38vw] items-center justify-between rounded-lg border px-2.5 text-[12px] transition-colors hover:border-[var(--border-strong)]"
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
            title={`${t("quick.title")} (${formatAccelerator(settings.quickCaptureShortcut)})`}
            aria-label={t("quick.title")}
            className="flex h-7 w-7 items-center justify-center rounded-lg transition-colors hover:bg-[var(--bg-hover)]"
            style={{ color: "var(--accent)" }}
          >
            <Zap size={14} />
          </button>

          <button
            type="button"
            onClick={() => void handleCreateNote()}
            title={`${t("sidebar.newNote")} (${formatAccelerator("CmdOrCtrl+N")})`}
            className="inline-flex h-7 items-center gap-1 rounded-lg px-2.5 text-[12px] font-medium text-white transition-opacity hover:opacity-92"
            style={{ background: "var(--accent)" }}
          >
            <Plus size={14} />
            <span className="hidden sm:inline">{t("sidebar.newNote")}</span>
          </button>

          <button
            type="button"
            onClick={toggleFocusMode}
            title={`${t("command.actionFocusMode")} (${formatAccelerator("CmdOrCtrl+\\")})`}
            aria-label={t("command.actionFocusMode")}
            className="flex h-7 w-7 items-center justify-center rounded-lg transition-colors hover:bg-[var(--bg-hover)]"
            style={{ color: isZen ? "var(--accent)" : "var(--text-secondary)" }}
          >
            <Maximize2 size={14} />
          </button>

          <button
            type="button"
            onClick={toggleRightSidebar}
            title={`${t("command.actionToggleRight")} (${formatAccelerator("Alt+CmdOrCtrl+B")})`}
            aria-label={t("command.actionToggleRight")}
            className="flex h-7 w-7 items-center justify-center rounded-lg transition-colors hover:bg-[var(--bg-hover)]"
            style={{
              color: settings.rightSidebarOpen ? "var(--accent)" : "var(--text-secondary)",
            }}
          >
            <PanelRight size={15} />
          </button>

          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            title={`${t("sidebar.settings")} (${formatAccelerator("CmdOrCtrl+,")})`}
            aria-label={t("sidebar.settings")}
            className="flex h-7 w-7 items-center justify-center rounded-lg transition-colors hover:bg-[var(--bg-hover)]"
            style={{ color: "var(--text-secondary)" }}
          >
            <Settings size={14} />
          </button>
        </div>
      </header>

      {/* Main Three-Pane + Collapsible Right Inspector Workspace */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {settings.leftSidebarOpen && (
          <>
            <Sidebar
              width={leftWidth}
              version={appInfo?.version}
              counts={counts}
              tags={tags}
              activeView={view}
              selectedTag={selectedTag}
              language={language}
              onSelectView={(v) => void flushPendingSave().then(() => setView(v))}
              onSelectTag={(tg) => void flushPendingSave().then(() => setTagFilter(tg))}
              onRenameTag={(oldN, newN) => void renameTag(oldN, newN)}
              onToggleTheme={commandActions.toggleTheme}
              onOpenSettings={() => setSettingsOpen(true)}
              onOpenShortcuts={() => setShortcutsOpen(true)}
            />
            <div
              className="pane-resizer"
              data-dragging={draggingPane === "left"}
              onPointerDown={(e) => {
                e.preventDefault();
                startResize("left", e.clientX);
              }}
            />
          </>
        )}

        {settings.listPaneOpen && (
          <>
            <NoteList
              ref={searchInputRef}
              width={listWidth}
              notes={notes}
              selectedNoteId={selectedNoteId}
              view={view}
              selectedTag={selectedTag}
              sortBy={sortBy}
              searchQuery={searchQuery}
              language={language}
              onSelectNote={(id) => void handleSelectNote(id)}
              onSelectTag={(tg) => void flushPendingSave().then(() => setTagFilter(tg))}
              onChangeSort={(s) => void setSortBy(s)}
              onChangeSearch={(q) => void setSearchQuery(q)}
              onTogglePin={(id) => void togglePin(id)}
              onPinToDesktop={(id) =>
                isTauriRuntime() && void flushPendingSave().then(() => api.openPinnedNote(id))
              }
              onExportNote={(id) => void handleExportSingle(id)}
              onSoftDelete={(id) => void flushPendingSave().then(() => softDelete(id))}
              onRestore={(id) => void restoreNote(id)}
              onPermanentDelete={handleRequestPermanentDelete}
              onEmptyTrash={handleRequestEmptyTrash}
            />
            <div
              className="pane-resizer"
              data-dragging={draggingPane === "list"}
              onPointerDown={(e) => {
                e.preventDefault();
                startResize("list", e.clientX);
              }}
            />
          </>
        )}

        {/* Center Editor Canvas */}
        <main className="flex min-w-0 flex-1 flex-col" style={{ background: "var(--bg-canvas)" }}>
          {activeNote ? (
            <>
              {/* Trash notice banner */}
              {activeNote.deletedAt !== null && (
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
                      onClick={() => void restoreNote(activeNote.id)}
                      className="inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[12px] font-medium text-white"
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

              {/* Editor Meta Header — 42px aligned with Right Inspector */}
              <div
                className="flex h-[42px] shrink-0 items-center justify-between border-b px-6 text-[12px]"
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
                      active={activeNote.isPinned}
                      onClick={() => void togglePin(activeNote.id)}
                    >
                      <Pin size={14} />
                    </HeaderBtn>
                    <HeaderBtn
                      title={`${t("list.pinToDesktop")} (${formatAccelerator("Alt+CmdOrCtrl+P")})`}
                      onClick={() =>
                        isTauriRuntime() &&
                        void flushPendingSave().then(() => api.openPinnedNote(activeNote.id))
                      }
                    >
                      <ExternalLink size={14} />
                    </HeaderBtn>
                    <HeaderBtn
                      title={`${t("list.exportMd")} (${formatAccelerator("CmdOrCtrl+Shift+E")})`}
                      onClick={() => void handleExportSingle(activeNote.id)}
                    >
                      <Download size={14} />
                    </HeaderBtn>
                    <HeaderBtn
                      title={t("list.moveToTrash")}
                      danger
                      onClick={() => void flushPendingSave().then(() => softDelete(activeNote.id))}
                    >
                      <Trash2 size={14} />
                    </HeaderBtn>
                  </div>
                )}
              </div>

              {/* Editor Body */}
              <div className="min-h-0 flex-1">
                <MarkdownEditor
                  ref={editorRef}
                  docKey={activeNote.id}
                  contentMd={activeNote.contentMd}
                  placeholder={t("editor.placeholder")}
                  editable={activeNote.deletedAt === null}
                  availableTags={tags}
                  language={language}
                  onChange={handleEditorChange}
                  footerRight={
                    <span className="text-[11.5px]" style={{ color: "var(--text-muted)" }}>
                      {savingState === "saving" ? t("editor.saving") : t("editor.saved")}
                    </span>
                  }
                />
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
                className="mt-5 inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-[13px] font-medium text-white transition-opacity hover:opacity-92"
                style={{ background: "var(--accent)" }}
              >
                <Plus size={15} />
                {t("sidebar.newNote")}
              </button>
            </div>
          )}
        </main>

        {/* Collapsible Right Inspector (Opt+Cmd+B / Ctrl+Alt+B) */}
        {settings.rightSidebarOpen && (
          <InspectorPanel
            note={activeNote}
            revisions={revisions}
            language={language}
            onJumpToHeading={(idx) => editorRef.current?.scrollToHeading(idx)}
            onRestoreRevision={(revId) => void handleRestoreRevision(revId)}
            onSelectTag={(tg) => void setTagFilter(tg)}
          />
        )}
      </div>

      {/* Subtle Floating Toast */}
      {toastMessage && (
        <div
          className="fixed bottom-5 right-5 z-50 rounded-xl border px-3.5 py-2 text-[12.5px] font-medium shadow-lg"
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

      {/* Native <dialog> Modals */}
      <CommandPalette
        open={paletteOpen}
        language={language}
        onClose={() => setPaletteOpen(false)}
        onSelectNote={(id) => void flushPendingSave().then(() => selectNoteAndReveal(id))}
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
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        onNotesImported={(count) => {
          void refreshAll(true);
          showToast(t("settings.importSuccess", { count }));
        }}
        onExportSuccess={(msg) => showToast(msg)}
      />

      <ShortcutsModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
    </div>
  );
}

function HeaderBtn({
  title,
  active,
  danger,
  onClick,
  children,
}: {
  title: string;
  active?: boolean;
  danger?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      onClick={onClick}
      className="flex h-7 w-7 items-center justify-center rounded-lg transition-colors hover:bg-[var(--bg-hover)]"
      style={{
        color: danger
          ? "var(--danger)"
          : active
            ? "var(--accent)"
            : "var(--text-secondary)",
      }}
    >
      {children}
    </button>
  );
}
