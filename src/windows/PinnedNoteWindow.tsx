import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ExternalLink, Pin, X } from "lucide-react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { MarkdownEditor, type MarkdownEditorHandle } from "@/components/editor/MarkdownEditor";
import { NoteSaveStatus } from "@/components/editor-save/NoteSaveStatus";
import { useUpdateParticipation } from "@/components/update/useUpdateParticipation";
import { ThemeAtmosphere } from "@/components/appearance/ThemeAtmosphere";
import { createNoteSave, errorReason } from "@/lib/noteSave";
import { api, currentWindowLabel, disposeTauriListeners, isTauriRuntime } from "@/lib/tauri";
import { useSettingsStore } from "@/stores/useSettingsStore";
import { translate } from "@/i18n";
import type { TagCount } from "@/types";

interface PinnedNoteWindowProps {
  noteId: string;
}

export function PinnedNoteWindow({ noteId }: PinnedNoteWindowProps) {
  return <PinnedNoteSession key={noteId} noteId={noteId} />;
}

function PinnedNoteSession({ noteId }: PinnedNoteWindowProps) {
  const { settings, loaded: settingsLoaded, loadSettings, applyExternalSettings } = useSettingsStore();
  const language = settings.language;
  const t = useCallback(
    (k: string, vars?: Record<string, string | number>) => translate(language, k, vars),
    [language]
  );

  const [tags, setTags] = useState<TagCount[]>([]);
  const tagsRequest = useRef(0);
  const [opacity, setOpacity] = useState(100);
  const opacityRef = useRef(100);
  opacityRef.current = opacity;
  const persistTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [{ editor, fetchNote }] = useState(() => {
    const editor = createNoteSave({
      update: api.updateNote,
      create: api.createNote,
      read: api.getNote,
      // Reconcile an external write that arrived while our own write was in flight.
      onWrite: () => void fetchNote(),
    });
    async function fetchNote() {
      if (!isTauriRuntime()) return;
      try {
        if (await editor.reload(noteId)) {
          setLoaded(true);
          setLoadError(null);
        }
      } catch (error) {
        setLoadError(errorReason(error));
      }
    }
    return { editor, fetchNote };
  });
  const saveState = useSyncExternalStore(editor.subscribe, editor.getVisibleSnapshot);
  const { note, editorVersion } = saveState;
  const editorRef = useRef<MarkdownEditorHandle | null>(null);
  useEffect(() => editor.watchPendingWork(() => editorRef.current?.hasPendingUpdateWork() ?? false), [editor]);
  const isUpdateFrozen = useUpdateParticipation({
    hasPendingWork: () => editorRef.current?.hasPendingUpdateWork() ?? false,
    flush: async () => await editor.flush() && editor.cleanCheckpoint() !== null,
  });

  const fetchTags = useCallback(async () => {
    const request = ++tagsRequest.current;
    try {
      const latest = await api.listTagsWithCounts();
      if (request === tagsRequest.current) setTags(latest);
    } catch (error) {
      console.error("Failed to load tags:", error);
    }
  }, []);

  useEffect(() => {
    void loadSettings().catch((error) => console.error("Failed to initialize settings:", error));
    void fetchNote();
    if (isTauriRuntime()) {
      void fetchTags();
      void api.getWorkspacePrefs().then((prefs) => {
        const saved = prefs.pinnedWindows[noteId] ?? prefs.pinnedWindows._last;
        if (saved && saved.opacity >= 72 && saved.opacity <= 100) {
          setOpacity(saved.opacity);
        }
      }).catch(() => {});
    }
  }, [loadSettings, fetchNote, fetchTags, noteId]);

  const schedulePersistGeometry = useCallback((nextOpacity = opacityRef.current) => {
    if (!isTauriRuntime()) return;
    clearTimeout(persistTimer.current);
    persistTimer.current = setTimeout(() => {
      const win = getCurrentWindow();
      void Promise.all([win.outerPosition(), win.innerSize(), win.scaleFactor()])
        .then(([pos, size, scale]) =>
          api.savePinnedWindowState(noteId, {
            x: Math.round(pos.x / scale),
            y: Math.round(pos.y / scale),
            width: Math.max(260, Math.round(size.width / scale)),
            height: Math.max(220, Math.round(size.height / scale)),
            opacity: Math.max(72, Math.min(100, Math.round(nextOpacity))),
          }),
        )
        .catch(() => {});
    }, 260);
  }, [noteId]);

  useEffect(() => {
    if (!isTauriRuntime()) return;
    const win = getCurrentWindow();
    const unMoved = win.onMoved(() => schedulePersistGeometry());
    const unResized = win.onResized(() => schedulePersistGeometry());
    return () => {
      clearTimeout(persistTimer.current);
      void unMoved.then((fn) => fn(), () => {});
      void unResized.then((fn) => fn(), () => {});
    };
  }, [schedulePersistGeometry]);

  useEffect(() => {
    if (!isTauriRuntime()) return;
    const label = currentWindowLabel();
    return disposeTauriListeners(
      api.onNotesChanged((ev) => {
        void fetchTags();
        if (ev.sourceWindow !== label && (ev.noteId === noteId || ev.noteId === null)) void fetchNote();
      }),
      api.onSettingsChanged(applyExternalSettings),
    );
  }, [noteId, fetchNote, fetchTags, applyExternalSettings]);

  const handleChange = useCallback((md: () => string) => editor.edit(editorVersion, md), [editor, editorVersion]);

  const afterSave = useCallback(async (action: () => Promise<unknown>) => {
    if (!isTauriRuntime() || isUpdateFrozen()) return;
    if (editorRef.current?.hasPendingUpdateWork()) {
      setActionError(t("editor.pending"));
      return;
    }
    setActionError(null);
    try {
      await editor.runAfterSave(() => isUpdateFrozen() ? undefined : action());
    } catch (error) {
      setActionError(errorReason(error));
    }
  }, [editor, isUpdateFrozen, t]);

  useEffect(() => {
    if (isTauriRuntime()) return disposeTauriListeners(
      api.onCloseRequest(() => void afterSave(() => api.closePinnedNote(noteId)))
    );
  }, [noteId, afterSave]);

  return (
    <div
      className="flex h-full w-full flex-col overflow-hidden border"
      style={{
        background: "var(--bg-canvas)",
        borderColor: "var(--border-strong)",
        opacity: opacity / 100,
      }}
    >
      {/* Draggable Mini Header */}
      <header
        data-tauri-drag-region
        className="drag-region flex items-center justify-between gap-2 border-b px-3 py-2 select-none"
        style={{
          background: "var(--bg-titlebar)",
          borderColor: "var(--border-subtle)",
        }}
      >
        <div className="flex min-w-0 items-center gap-1.5 pointer-events-none">
          <Pin size={12} style={{ color: "var(--accent)" }} className="shrink-0" />
          <span
            className="truncate text-[12px] font-semibold"
            style={{ color: "var(--text-primary)" }}
          >
            {note?.title || t("list.untitled")}
          </span>
        </div>

        <div className="no-drag flex items-center gap-1.5">
          <input
            type="range"
            min={72}
            max={100}
            value={opacity}
            aria-label={t("pin.opacity")}
            data-tooltip={t("pin.opacity") + " · " + opacity + "%"}
            onChange={(e) => {
              const next = Number(e.target.value);
              setOpacity(next);
              schedulePersistGeometry(next);
            }}
            className="w-12 accent-[var(--accent)] cursor-pointer"
          />
          <button
            type="button"
            aria-label={t("pin.openInMain")}
            disabled={!note}
            onClick={() => void afterSave(() => api.openMainWindow(noteId))}
            className="flex h-6 w-6 items-center justify-center rounded-md hover:bg-[var(--bg-hover)]"
            style={{ color: "var(--text-secondary)" }}
          >
            <ExternalLink size={12} />
          </button>
          <button
            type="button"
            aria-label={t("pin.close")}
            onClick={() => void afterSave(() => api.closePinnedNote(noteId))}
            className="flex h-6 w-6 items-center justify-center rounded-md hover:bg-[var(--bg-hover)]"
            style={{ color: "var(--text-secondary)" }}
          >
            <X size={13} />
          </button>
        </div>
      </header>

      <div className="min-h-0 flex-1">
        <ThemeAtmosphere />
        {note && settingsLoaded ? (
          <MarkdownEditor
            ref={editorRef}
            docKey={`pin-${note.id}-${editorVersion}`}
            noteId={note.id}
            contentMd={saveState.editorContentMd}
            placeholder={t("editor.placeholder")}
            editable={note.deletedAt === null}
            compact
            showToolbar={false}
            availableTags={tags}
            language={language}
            onDraft={handleChange}
          />
        ) : !note && loaded && !loadError ? (
          <p className="px-4 py-3 text-[12px]" role="status">{t("editor.noteUnavailable")}</p>
        ) : null}
      </div>
      {note?.deletedAt != null && <p className="px-3 py-1 text-[12px]" role="status">{t("editor.trashBanner")}</p>}
      {loadError && (
        <div className="px-3 py-1 text-[12px]" style={{ color: "var(--danger)" }}>
          <span role="alert">{t("editor.actionFailed", { reason: loadError })}</span>{" "}
          <button type="button" className="underline" onClick={() => void fetchNote()}>{t("editor.retryLoad")}</button>
        </div>
      )}
      {actionError && (
        <p className="px-3 py-1 text-[12px]" role="alert" style={{ color: "var(--danger)" }}>
          {t("editor.actionFailed", { reason: actionError })}
        </p>
      )}
      {note && <NoteSaveStatus editor={editor} state={saveState} t={t} />}
    </div>
  );
}
