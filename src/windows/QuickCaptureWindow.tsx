import { useCallback, useEffect, useRef, useState } from "react";
import { Check, CornerDownLeft, ExternalLink, Eraser, Feather } from "lucide-react";
import { MarkdownEditor, type MarkdownEditorHandle } from "@/components/editor/MarkdownEditor";
import { useUpdateParticipation } from "@/components/update/useUpdateParticipation";
import { ThemeAtmosphere } from "@/components/appearance/ThemeAtmosphere";
import { api, isTauriRuntime } from "@/lib/tauri";
import { createDraftWriter, type DraftStatus } from "@/lib/quickDraft";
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
  const [docNumber, setDocNumber] = useState(0);
  const [tags, setTags] = useState<TagCount[]>([]);
  const [savedFlash, setSavedFlash] = useState(false);
  const [draftStatus, setDraftStatus] = useState<DraftStatus>("saved");
  const [actionFailed, setActionFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const latestContent = useRef("");
  const edited = useRef(false);
  const busyRef = useRef(false);
  const submittedContent = useRef<string | null>(null);
  const [writer] = useState(() => createDraftWriter(
    (md) => isTauriRuntime() ? api.saveDraft(md) : Promise.resolve(),
    setDraftStatus,
  ));
  const isUpdateFrozen = useUpdateParticipation({
    hasPendingWork: () => busyRef.current || (editorRef.current?.hasPendingUpdateWork() ?? false),
    // An unedited editor may still be loading an existing on-disk draft.
    flush: async () => !edited.current || writer.flush(latestContent.current),
  });

  useEffect(() => {
    if (!isTauriRuntime()) return;
    let cancelled = false;
    void loadSettings().then(() => Promise.all([api.getDraft(), api.listTagsWithCounts()]))
      .then(([draft, tagList]) => {
        if (cancelled) return;
        setTags(tagList);
        if (!edited.current) {
          latestContent.current = draft;
          setContent(draft);
        }
      }).catch(() => { if (!cancelled) setActionFailed(true); });
    return () => { cancelled = true; };
  }, [loadSettings]);

  useEffect(() => {
    if (!isTauriRuntime()) return;
    let unlistenOpen: (() => void) | undefined;
    let unlistenSettings: (() => void) | undefined;
    let unlistenNotes: (() => void) | undefined;

    void api.onQuickCaptureOpened(() => {
      void api.listTagsWithCounts().then(setTags);
      setTimeout(() => {
        if (!isUpdateFrozen()) editorRef.current?.focus("end");
      }, 30);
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
  }, [applyExternalSettings, isUpdateFrozen]);

  const handleChange = useCallback((md: string) => {
    if (busyRef.current) return;
    edited.current = true;
    latestContent.current = md;
    setContent(md);
    setActionFailed(false);
    writer.schedule(md);
  }, [writer]);

  const resetDraft = useCallback(() => {
    submittedContent.current = null;
    latestContent.current = "";
    setContent("");
    setDocNumber((number) => number + 1);
  }, []);

  const runDraftAction = useCallback(async (action: () => Promise<void>) => {
    if (busyRef.current || isUpdateFrozen()) return;
    busyRef.current = true;
    edited.current = true;
    setBusy(true);
    setActionFailed(false);
    try {
      await action();
    } catch {
      setActionFailed(true);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }, [isUpdateFrozen]);

  const handleSaveAndClose = useCallback(() => runDraftAction(async () => {
    const md = latestContent.current;
    if (md.trim() && submittedContent.current !== md) {
      if (!(await writer.flush(md))) return;
      if (isTauriRuntime()) await api.createNote(md);
      submittedContent.current = md;
    }
    if (!(await writer.flush(""))) return;
    resetDraft();
    if (md.trim()) {
      setSavedFlash(true);
      await new Promise((resolve) => window.setTimeout(resolve, 220));
      setSavedFlash(false);
    }
    if (isTauriRuntime()) await api.hideQuickCapture();
  }), [resetDraft, runDraftAction, writer]);

  const handleClearDraft = () => runDraftAction(async () => {
    if (await writer.flush("")) resetDraft();
  });

  const hideWithDraft = useCallback((openMain = false) => runDraftAction(async () => {
    if (!isTauriRuntime()) return;
    const md = latestContent.current;
    const alreadySubmitted = submittedContent.current === md;
    if (!(await writer.flush(alreadySubmitted ? "" : md))) return;
    if (alreadySubmitted) resetDraft();
    if (openMain) await api.openMainWindow();
    await api.hideQuickCapture();
  }), [resetDraft, runDraftAction, writer]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.defaultPrevented || e.key !== "Escape") return;
      e.preventDefault();
      void hideWithDraft();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [hideWithDraft]);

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
          background: "var(--bg-titlebar)",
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
          {!savedFlash && (actionFailed || draftStatus === "error") && (
            <span className="text-[11px]" role="status">· {t("quick.draftFailed")}</span>
          )}
          {!savedFlash && !actionFailed && draftStatus !== "error" && content.trim().length > 0 && (
            <span className="text-[11px]" role="status" style={{ color: "var(--text-muted)" }}>
              · {t(draftStatus === "saving" ? "editor.saving" : "quick.draftSaved")}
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
              disabled={busy}
              title={t("quick.clearDraft")}
              className="flex items-center gap-1 rounded-md px-2 py-1 text-[11.5px] transition-colors hover:bg-[var(--bg-hover)]"
              style={{ color: "var(--text-secondary)" }}
            >
              <Eraser size={12} />
            </button>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={() => void hideWithDraft(true)}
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
        <ThemeAtmosphere />
        <MarkdownEditor
          key={docNumber}
          ref={editorRef}
          docKey={`quick-${docNumber}`}
          editable={!busy}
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
              disabled={busy}
              className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1 text-[12px] font-medium text-[var(--on-accent)] transition-colors"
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
