import { useCallback, useEffect, useRef, useState } from "react";
import { ExternalLink, Pin, X } from "lucide-react";
import { MarkdownEditor } from "@/components/editor/MarkdownEditor";
import { api, isTauriRuntime } from "@/lib/tauri";
import { useSettingsStore } from "@/stores/useSettingsStore";
import { translate } from "@/i18n";
import type { Note, TagCount } from "@/types";

interface PinnedNoteWindowProps {
  noteId: string;
}

export function PinnedNoteWindow({ noteId }: PinnedNoteWindowProps) {
  const { settings, loadSettings, applyExternalSettings } = useSettingsStore();
  const language = settings.language;
  const t = useCallback((k: string) => translate(language, k), [language]);

  const [note, setNote] = useState<Note | null>(null);
  const [tags, setTags] = useState<TagCount[]>([]);
  const [opacity, setOpacity] = useState(100);
  const saveTimerRef = useRef<number | null>(null);
  const pendingMdRef = useRef<string | null>(null);
  const localHashRef = useRef<string>("");

  const flushPendingSave = useCallback(async () => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const md = pendingMdRef.current;
    if (md === null) return;
    pendingMdRef.current = null;
    if (isTauriRuntime()) {
      const updated = await api.updateNote(noteId, md);
      localHashRef.current = updated.contentHash;
    }
  }, [noteId]);

  const fetchNote = useCallback(async () => {
    if (!isTauriRuntime()) return;
    try {
      const [loaded, tagList] = await Promise.all([
        api.getNote(noteId),
        api.listTagsWithCounts(),
      ]);
      // Skip overwriting active editor when user has unsaved edits or this is our own echo
      if (pendingMdRef.current !== null || saveTimerRef.current !== null) {
        setTags(tagList);
        return;
      }
      if (loaded.contentHash === localHashRef.current) {
        setTags(tagList);
        return;
      }
      setNote(loaded);
      localHashRef.current = loaded.contentHash;
      setTags(tagList);
    } catch {
      await api.closePinnedNote(noteId);
    }
  }, [noteId]);

  useEffect(() => {
    void loadSettings().then(() => fetchNote());
  }, [loadSettings, fetchNote]);

  useEffect(() => {
    if (!isTauriRuntime()) return;
    let unlistenNotes: (() => void) | undefined;
    let unlistenSettings: (() => void) | undefined;

    void api.onNotesChanged((ev) => {
      if (ev.noteId === noteId || ev.noteId === null) {
        void fetchNote();
      }
    }).then((fn) => {
      unlistenNotes = fn;
    });

    void api.onSettingsChanged((next) => applyExternalSettings(next)).then((fn) => {
      unlistenSettings = fn;
    });

    return () => {
      unlistenNotes?.();
      unlistenSettings?.();
    };
  }, [noteId, fetchNote, applyExternalSettings]);

  const handleChange = useCallback(
    (md: string) => {
      pendingMdRef.current = md;
      setNote((prev) => (prev ? { ...prev, contentMd: md } : prev));
      if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = window.setTimeout(() => {
        saveTimerRef.current = null;
        void flushPendingSave();
      }, 300);
    },
    [flushPendingSave]
  );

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
          background: "var(--bg-sidebar)",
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
            title={t("pin.opacity")}
            aria-label={t("pin.opacity")}
            onChange={(e) => setOpacity(Number(e.target.value))}
            className="w-12 accent-[var(--accent)] cursor-pointer"
          />
          <button
            type="button"
            title={t("pin.openInMain")}
            aria-label={t("pin.openInMain")}
            onClick={() =>
              isTauriRuntime() && void flushPendingSave().then(() => api.openMainWindow(noteId))
            }
            className="flex h-6 w-6 items-center justify-center rounded-md hover:bg-[var(--bg-hover)]"
            style={{ color: "var(--text-secondary)" }}
          >
            <ExternalLink size={12} />
          </button>
          <button
            type="button"
            title={t("pin.close")}
            aria-label={t("pin.close")}
            onClick={() =>
              isTauriRuntime() && void flushPendingSave().then(() => api.closePinnedNote(noteId))
            }
            className="flex h-6 w-6 items-center justify-center rounded-md hover:bg-[var(--bg-hover)]"
            style={{ color: "var(--text-secondary)" }}
          >
            <X size={13} />
          </button>
        </div>
      </header>

      <div className="min-h-0 flex-1">
        {note && (
          <MarkdownEditor
            docKey={`pin-${note.id}`}
            contentMd={note.contentMd}
            placeholder={t("editor.placeholder")}
            compact
            showToolbar={false}
            availableTags={tags}
            language={language}
            onChange={handleChange}
          />
        )}
      </div>
    </div>
  );
}
