import { useCallback, useEffect, useRef, useState } from "react";
import { Check, CornerDownLeft, ExternalLink, Eraser, Feather } from "lucide-react";
import { MarkdownEditor, type MarkdownEditorHandle } from "@/components/editor/MarkdownEditor";
import { api, isTauriRuntime } from "@/lib/tauri";
import { formatAccelerator } from "@/lib/platform";
import { useSettingsStore } from "@/stores/useSettingsStore";
import { translate } from "@/i18n";
import type { TagCount } from "@/types";

export function QuickCaptureWindow() {
  const { settings, loadSettings, applyExternalSettings } = useSettingsStore();
  const language = settings.language;
  const t = useCallback((k: string) => translate(language, k), [language]);

  const editorRef = useRef<MarkdownEditorHandle | null>(null);
  const [content, setContent] = useState("");
  const [docKey, setDocKey] = useState("quick-0");
  const [tags, setTags] = useState<TagCount[]>([]);
  const [savedFlash, setSavedFlash] = useState(false);
  const draftTimerRef = useRef<number | null>(null);
  const isSavingRef = useRef(false);

  const loadTagsAndDraft = useCallback(async () => {
    if (!isTauriRuntime()) return;
    const [draft, tagList] = await Promise.all([api.getDraft(), api.listTagsWithCounts()]);
    setTags(tagList);
    if (draft) {
      setContent(draft);
    }
  }, []);

  useEffect(() => {
    void loadSettings().then(() => loadTagsAndDraft());
  }, [loadSettings, loadTagsAndDraft]);

  useEffect(() => {
    if (!isTauriRuntime()) return;
    let unlistenOpen: (() => void) | undefined;
    let unlistenSettings: (() => void) | undefined;
    let unlistenNotes: (() => void) | undefined;

    void api.onQuickCaptureOpened(() => {
      void api.listTagsWithCounts().then(setTags);
      setTimeout(() => editorRef.current?.focus("end"), 30);
    }).then((fn) => {
      unlistenOpen = fn;
    });

    void api.onSettingsChanged((next) => applyExternalSettings(next)).then((fn) => {
      unlistenSettings = fn;
    });

    void api.onNotesChanged(() => {
      void api.listTagsWithCounts().then(setTags);
    }).then((fn) => {
      unlistenNotes = fn;
    });

    return () => {
      unlistenOpen?.();
      unlistenSettings?.();
      unlistenNotes?.();
    };
  }, [applyExternalSettings]);

  const handleChange = useCallback((md: string) => {
    setContent(md);
    if (draftTimerRef.current !== null) window.clearTimeout(draftTimerRef.current);
    draftTimerRef.current = window.setTimeout(() => {
      if (isTauriRuntime()) {
        void api.saveDraft(md);
      }
    }, 250);
  }, []);

  const handleSaveAndClose = useCallback(async () => {
    if (isSavingRef.current) return;
    const trimmed = content.trim();
    if (!trimmed) {
      if (isTauriRuntime()) await api.hideQuickCapture();
      return;
    }
    isSavingRef.current = true;
    try {
      if (draftTimerRef.current !== null) window.clearTimeout(draftTimerRef.current);
      if (isTauriRuntime()) {
        await api.createNote(content);
        await api.saveDraft("");
      }
      setContent("");
      setDocKey((prev) => `quick-${Date.now()}-${prev.length}`);
      setSavedFlash(true);
      window.setTimeout(async () => {
        setSavedFlash(false);
        isSavingRef.current = false;
        if (isTauriRuntime()) {
          await api.hideQuickCapture();
        }
      }, 220);
    } catch (err) {
      isSavingRef.current = false;
      console.error("Failed to save quick capture:", err);
    }
  }, [content]);

  const handleClearDraft = async () => {
    setContent("");
    setDocKey(`quick-${Date.now()}`);
    if (isTauriRuntime()) {
      await api.saveDraft("");
    }
    editorRef.current?.focus("start");
  };

  // Esc hides quick capture while preserving draft (respects IME & tag autocomplete Esc)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.defaultPrevented) return;
      if (e.key === "Escape") {
        e.preventDefault();
        if (isTauriRuntime()) {
          void api.saveDraft(content).then(() => api.hideQuickCapture());
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [content]);

  return (
    <div
      className="flex h-full w-full flex-col overflow-hidden border"
      style={{
        background: "var(--bg-elevated)",
        borderColor: "var(--border-strong)",
      }}
    >
      {/* Frameless Draggable Header */}
      <header
        data-tauri-drag-region
        className="drag-region flex items-center justify-between border-b px-4 py-2.5 select-none"
        style={{
          borderColor: "var(--border-subtle)",
          background: "var(--bg-sidebar)",
        }}
      >
        <div className="flex items-center gap-2 pointer-events-none">
          <span
            className="flex h-5 w-5 items-center justify-center rounded-md"
            style={{ background: "var(--accent-soft)", color: "var(--accent)" }}
          >
            <Feather size={12} />
          </span>
          <span className="text-[12.5px] font-semibold" style={{ color: "var(--text-primary)" }}>
            {t("quick.title")}
          </span>
          {content.trim().length > 0 && !savedFlash && (
            <span className="text-[11px]" style={{ color: "var(--text-muted)" }}>
              · {t("quick.draftSaved")}
            </span>
          )}
          {savedFlash && (
            <span
              className="inline-flex items-center gap-1 text-[11.5px] font-medium"
              style={{ color: "var(--success)" }}
            >
              <Check size={12} />
              {t("quick.savedFeedback")}
            </span>
          )}
        </div>

        <div className="no-drag flex items-center gap-1">
          {content.trim().length > 0 && (
            <button
              type="button"
              onClick={handleClearDraft}
              title={t("quick.clearDraft")}
              className="flex items-center gap-1 rounded-md px-2 py-1 text-[11.5px] transition-colors hover:bg-[var(--bg-hover)]"
              style={{ color: "var(--text-secondary)" }}
            >
              <Eraser size={12} />
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              if (isTauriRuntime()) {
                void api.openMainWindow().then(() => api.hideQuickCapture());
              }
            }}
            className="flex items-center gap-1 rounded-md px-2 py-1 text-[11.5px] transition-colors hover:bg-[var(--bg-hover)]"
            style={{ color: "var(--text-secondary)" }}
          >
            <ExternalLink size={12} />
            <span>{t("quick.openInMain")}</span>
          </button>
        </div>
      </header>

      {/* Compact Real-Time Markdown Editor */}
      <div className="min-h-0 flex-1">
        <MarkdownEditor
          ref={editorRef}
          docKey={docKey}
          contentMd={content}
          placeholder={t("editor.quickPlaceholder")}
          compact
          autoFocus
          availableTags={tags}
          language={language}
          onChange={handleChange}
          onSubmitShortcut={handleSaveAndClose}
          footerRight={
            <button
              type="button"
              onClick={handleSaveAndClose}
              className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1 text-[12px] font-medium text-white transition-colors"
              style={{
                background: "var(--accent)",
              }}
            >
              <CornerDownLeft size={12} />
              <span>{t("quick.saveAndClose")}</span>
              <span className="opacity-80 text-[10.5px]">
                {formatAccelerator("CmdOrCtrl+Enter")}
              </span>
            </button>
          }
        />
      </div>
    </div>
  );
}
