import { ThemedSelect } from "@/components/common/ThemedSelect";
import { useCallback, useEffect, useRef, useState } from "react";
import { CornerDownLeft, ExternalLink, Eraser, Feather, X } from "lucide-react";
import { MarkdownEditor, type MarkdownEditorHandle } from "@/components/editor/MarkdownEditor";
import { useUpdateParticipation } from "@/components/update/useUpdateParticipation";
import { ThemeAtmosphere } from "@/components/appearance/ThemeAtmosphere";
import { getCurrentWindow, LogicalSize } from "@tauri-apps/api/window";
import { api, disposeTauriListeners, isTauriRuntime } from "@/lib/tauri";
import { createDraftWriter, type DraftStatus } from "@/lib/quickDraft";
import { isDismissKey } from "@/lib/dismissShortcut";
import { formatAccelerator, isMac } from "@/lib/platform";
import { useSettingsStore } from "@/stores/useSettingsStore";
import { translate } from "@/i18n";
import type { CaptureTarget, TagCount, NoteSummary } from "@/types";

export function QuickCaptureWindow() {
  const { settings, loadSettings, applyExternalSettings } = useSettingsStore();
  const language = settings.language;
  const t = useCallback((k: string, vars?: Record<string, string>) => translate(language, k, vars), [language]);

  const rootRef = useRef<HTMLDivElement | null>(null);
  const editorWrapRef = useRef<HTMLDivElement | null>(null);
  const autoHeightEnabled = useRef(true);
  const lastProgrammaticHeight = useRef(300);
  const lastProgrammaticResizeAt = useRef(0);
  const editorRef = useRef<MarkdownEditorHandle | null>(null);
  const [destination, setDestination] = useState("new");
  const [recent, setRecent] = useState<NoteSummary[]>([]);
  const target = useRef<CaptureTarget | undefined>(undefined);
  const [content, setContent] = useState("");
  const [docNumber, setDocNumber] = useState(0);
  const [tags, setTags] = useState<TagCount[]>([]);
  const [ready, setReady] = useState(!isTauriRuntime());
  const [retry, setRetry] = useState(0);
  const [undo, setUndo] = useState("");
  const [pendingOpen, setPendingOpen] = useState<string | null>(null);
  const [draftStatus, setDraftStatus] = useState<DraftStatus>("saved");
  const [error, setError] = useState<"quick.draftFailed" | "quick.targetChanged" | "editor.pending" | null>(null);
  const [busy, setBusy] = useState(false);
  const latestContent = useRef("");
  const busyRef = useRef(false);
  const requestId = useRef<string | null>(null);
  const [writer] = useState(() => createDraftWriter(
    (md) => isTauriRuntime() ? api.saveDraft(md) : Promise.resolve(),
    setDraftStatus,
  ));
  const isUpdateFrozen = useUpdateParticipation({
    hasPendingWork: () => busyRef.current || (editorRef.current?.hasPendingUpdateWork() ?? false),
    flush: () => writer.flushPending(latestContent.current),
  });

  useEffect(() => {
    if (!isTauriRuntime()) return;
    let cancelled = false;
    void loadSettings().then(() => api.getDraft()).then((draft) => {
      if (cancelled) return;
      latestContent.current = draft;
      setContent(draft);
      setReady(true);
      setError(null);
    }).catch(() => { if (!cancelled) setError("quick.draftFailed"); });
    return () => { cancelled = true; };
  }, [loadSettings, retry]);

  useEffect(() => {
    if (!isTauriRuntime()) return;
    let current = true;
    const loadTags = () => {
      void api.listNotes({view:"all", sortBy:"updated"}).then(rows => {
        if (current) setRecent(rows.slice(0, 10));
      }).catch(() => {});
      void api.listTagsWithCounts().then((items) => { if (current) setTags(items); }).catch(() => {});
    };
    loadTags();
    const dispose = disposeTauriListeners(
      api.onQuickCaptureOpened(() => {
        autoHeightEnabled.current = true;
        if (!isUpdateFrozen()) editorRef.current?.focus();
        loadTags();
      }),
      api.onSettingsChanged(applyExternalSettings),
    );
    return () => { current = false; dispose(); };
  }, [applyExternalSettings, isUpdateFrozen]);

  // Gently auto-grow the quick capture window between 280px and 480px until the user manually resizes it.
  useEffect(() => {
    if (!isTauriRuntime() || !ready) return;
    const win = getCurrentWindow();
    const wrap = editorWrapRef.current;
    if (!wrap) return;
    let frame = 0;
    let observedPm: HTMLElement | null = null;
    const measure = () => {
      if (!autoHeightEnabled.current) return;
      const root = rootRef.current;
      const scrollEl = wrap.querySelector<HTMLElement>(".fleeting-editor");
      const pm = wrap.querySelector<HTMLElement>(".ProseMirror");
      if (!root || !scrollEl || !pm) return;
      const chromeHeight =
        root.offsetHeight > 0 && scrollEl.clientHeight > 0
          ? Math.max(84, root.offsetHeight - scrollEl.clientHeight)
          : 112;
      const scrollStyle = getComputedStyle(scrollEl);
      const scrollPadY =
        (parseFloat(scrollStyle.paddingTop) || 0) +
        (parseFloat(scrollStyle.paddingBottom) || 0);
      const pmStyle = getComputedStyle(pm);
      const pmPadY =
        (parseFloat(pmStyle.paddingTop) || 0) +
        (parseFloat(pmStyle.paddingBottom) || 0);
      let contentHeight = pmPadY;
      const first = pm.firstElementChild;
      const last = pm.lastElementChild;
      if (first && last) {
        const firstMarginTop = parseFloat(getComputedStyle(first).marginTop) || 0;
        const lastMarginBottom = parseFloat(getComputedStyle(last).marginBottom) || 0;
        contentHeight +=
          (last.getBoundingClientRect().bottom - first.getBoundingClientRect().top) +
          firstMarginTop +
          lastMarginBottom;
      }
      const target = Math.max(280, Math.min(480, Math.ceil(chromeHeight + scrollPadY + contentHeight + 8)));
      if (Math.abs(target - lastProgrammaticHeight.current) < 6) return;
      lastProgrammaticHeight.current = target;
      lastProgrammaticResizeAt.current = Date.now();
      void win.innerSize().then(async (cur) => {
        const scale = await win.scaleFactor();
        const width = Math.max(460, Math.round(cur.width / scale));
        await win.setSize(new LogicalSize(width, target));
      }).catch(() => {});
    };
    const scheduleMeasure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };
    const ro = new ResizeObserver(scheduleMeasure);
    const observePmIfReady = () => {
      const pm = wrap.querySelector<HTMLElement>(".ProseMirror");
      if (pm && pm !== observedPm) {
        if (observedPm) ro.unobserve(observedPm);
        observedPm = pm;
        ro.observe(pm);
      }
    };
    const mo = new MutationObserver(() => {
      observePmIfReady();
      scheduleMeasure();
    });
    observePmIfReady();
    mo.observe(wrap, { childList: true, subtree: true, characterData: true });
    scheduleMeasure();
    const unlistenResize = win.onResized(async ({ payload }) => {
      if (Date.now() - lastProgrammaticResizeAt.current < 250) return;
      const scale = await win.scaleFactor();
      const h = Math.round(payload.height / scale);
      if (Math.abs(h - lastProgrammaticHeight.current) > 16) {
        autoHeightEnabled.current = false;
      }
    });
    return () => {
      cancelAnimationFrame(frame);
      ro.disconnect();
      mo.disconnect();
      void unlistenResize.then((fn) => fn(), () => {});
    };
  }, [ready, docNumber]);

  const handleChange = useCallback((md: string) => {
    if (!ready || busyRef.current) return;
    requestId.current = null;
    setUndo("");
    latestContent.current = md;
    setContent(md);
    setError(null);
    writer.schedule(md);
  }, [writer, ready]);

  const resetDraft = useCallback(() => {
    requestId.current = null;
    target.current = undefined;
    setDestination("new");
    latestContent.current = "";
    setContent("");
    setDocNumber((number) => number + 1);
  }, []);

  const runDraftAction = useCallback(async (action: () => Promise<void>) => {
    if (busyRef.current || isUpdateFrozen()) return;
    if (editorRef.current?.hasPendingUpdateWork()) {
      setError("editor.pending");
      return;
    }
    busyRef.current = true;
    setBusy(true);
    if (ready) setError(null);
    try {
      await action();
    } catch (err) {
      setError(String(err).includes("NOTE_EDIT_CONFLICT") ? "quick.targetChanged" : "quick.draftFailed");
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }, [isUpdateFrozen, ready]);

  const submit = useCallback((continueWriting: boolean) => runDraftAction(async () => {
    const md = latestContent.current;
    if (!ready || !md.trim()) return;
    if (!requestId.current) {
      if (!(await writer.flushPending(md))) return;
      requestId.current = crypto.randomUUID();
    }
    const id = isTauriRuntime() ? await api.commitQuickCapture(requestId.current, md, target.current) : "";
    resetDraft();
    setUndo("");
    if (continueWriting && id) {
      setPendingOpen(id);
      await api.openMainWindow(id);
      setPendingOpen(null);
    }
    if (isTauriRuntime()) await api.hideQuickCapture(!continueWriting);
  }), [ready, resetDraft, runDraftAction, writer]);

  const handleClearDraft = () => runDraftAction(async () => {
    if (ready && await writer.flush("")) {
      setUndo(latestContent.current);
      resetDraft();
    }
  });

  const hideWithDraft = useCallback((openMain = false) => runDraftAction(async () => {
    if (!isTauriRuntime()) return;
    // An unacknowledged commit already flushed this revision. Rewriting it could
    // resurrect a draft cleared by a successful transaction whose reply was lost.
    if (!(await writer.flushPending(latestContent.current))) return;
    if (openMain) {
      await api.openMainWindow(pendingOpen ?? undefined);
      setPendingOpen(null);
    }
    await api.hideQuickCapture(!openMain);
  }), [pendingOpen, runDraftAction, writer]);

  useEffect(() => {
    const dispose = isTauriRuntime()
      ? disposeTauriListeners(api.onCloseRequest(() => void hideWithDraft()))
      : undefined;

    // Window capture gives tag suggestions first refusal. Document capture also
    // works when focus has fallen back to body, before ProseMirror consumes Esc.
    const dismiss = (event: KeyboardEvent) => {
      if (event.key === "Escape" && document.querySelector('[role="combobox"][aria-expanded="true"]')) return;
      if (!isDismissKey(event, isMac()) || document.querySelector("dialog[open]")) return;
      event.preventDefault();
      event.stopPropagation();
      void hideWithDraft();
    };
    document.addEventListener("keydown", dismiss, true);
    return () => {
      document.removeEventListener("keydown", dismiss, true);
      dispose?.();
    };
  }, [hideWithDraft]);

  const hasContent = !!content.trim();
  const closeLabel = t(hasContent ? "quick.keep" : "quick.hide");
  const issue = error ?? (draftStatus === "error" ? "quick.saveFailed" : null);

  return (
    <div
      ref={rootRef}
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
        <div className="flex min-w-0 items-center gap-2 pointer-events-none">
          <span
            className="flex h-5 w-5 items-center justify-center rounded-md"
            style={{ background: "var(--accent-soft)", color: "var(--accent)" }}
          >
            <Feather size={12} />
          </span>
          <span className="capture-title shrink-0 text-[13px] font-semibold" style={{ color: "var(--text-primary)" }}>
            {t("quick.title")}
          </span>
          {destination === "new" && !issue && hasContent && (
            <span className="truncate text-xs text-[var(--text-muted)]" role="status">
              {t(draftStatus === "saving" ? "editor.saving" : "quick.draftSaved")}
            </span>
          )}
        </div>

        <div className="no-drag flex shrink-0 items-center gap-1">
          <ThemedSelect label={t("desk.destination")} className="capture-target"
            disabled={busy || !ready} value={destination}
            options={[
              { value: "new", label: t("desk.new") },
              { value: "daily", label: t("desk.today") },
              ...(target.current?.kind === "append" && !recent.some(n => n.id === destination)
                ? [{ value: destination, label: t("quick.missing"), disabled: true }] : []),
              ...recent.map(n => ({
                value: n.id,
                label: t("desk.append") + " · " + (n.title || t("list.untitled")),
                shortLabel: n.title || t("list.untitled"),
                detail: n.id.slice(-4),
              })),
            ]}
            onChange={choice => {
              void runDraftAction(async () => {
                const next = choice === "new" || choice === "daily" ? null : await api.getNote(choice);
                if (next?.deletedAt != null) throw new Error("Note deleted");
                target.current = next ? { kind:"append", id:next.id, hash:next.contentHash } :
                  choice === "daily" ? { kind: "daily" } : undefined;
                setDestination(choice);
                requestId.current = null;
                editorRef.current?.focus();
              });
            }} />
          {undo && !content && <button type="button" disabled={busy} className="text-xs underline" onClick={() => {
            handleChange(undo);
            setDocNumber((number) => number + 1);
          }}>{t("quick.undo")}</button>}
          {hasContent && (
            <button
              type="button"
              onClick={handleClearDraft}
              disabled={busy}
              aria-label={t("quick.clearDraft")}
              className="flex items-center gap-1 rounded-md px-2 py-1 text-[11.5px] transition-colors hover:bg-[var(--bg-hover)]"
              style={{ color: "var(--text-secondary)" }}
            >
              <Eraser size={12} />
            </button>
          )}
          <button
            type="button"
            disabled={busy || !ready}
            data-tooltip={hasContent ? t("tips.continue") : undefined}
            onClick={() => void (hasContent ? submit(true) : hideWithDraft(true))}
            className="flex items-center gap-1 rounded-md px-2 py-1 text-[11.5px] transition-colors hover:bg-[var(--bg-hover)]"
            style={{ color: "var(--text-secondary)" }}
          >
            <ExternalLink size={12} />
            <span>{t(hasContent ? "quick.continue" : "quick.openInMain")}</span>
          </button>
          <button
            type="button"
            disabled={busy}
            aria-label={closeLabel}
            aria-keyshortcuts="Escape"
            data-shortcut="Esc"
            onClick={() => void hideWithDraft()}
            className="flex h-8 items-center gap-1 rounded-md px-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
          >
            <kbd className="kbd-pill">Esc</kbd>
            <X size={16} />
          </button>
        </div>
      </header>

      {issue && (
        <div role="alert" className="flex items-center justify-between gap-2 px-4 py-1 text-xs text-[var(--danger)]">
          {t(!ready ? "quick.loadFailed" : issue)}
          {!ready && <button type="button" className="underline" onClick={() => setRetry((n) => n + 1)}>{t("editor.retryLoad")}</button>}
          {ready && draftStatus === "error" && (
            <button type="button" className="underline" onClick={() => void runDraftAction(async () => { await writer.flushPending(latestContent.current); })}>
              {t("editor.retrySave")}
            </button>
          )}
        </div>
      )}
      {/* Compact Real-Time Markdown Editor */}
      <div ref={editorWrapRef} className="min-h-0 flex-1">
        <ThemeAtmosphere />
        {ready && <MarkdownEditor
          key={docNumber}
          ref={editorRef}
          docKey={`quick-${docNumber}`}
          editable={!busy}
          contentMd={content}
          placeholder={t("editor.quickPlaceholder", { paste: formatAccelerator("CmdOrCtrl+V") })}
          compact
          autoFocus
          availableTags={tags}
          language={language}
          onChange={handleChange}
          onSubmitShortcut={() => void submit(false)}
          footerRight={
            <button
              type="button"
              onClick={() => void submit(false)}
              disabled={busy || !hasContent}
              data-tooltip={t("quick.saveAndClose")}
              data-shortcut={formatAccelerator("CmdOrCtrl+Enter")}
              data-hint={!hasContent ? t("tips.writeFirst") : undefined}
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
        />}
      </div>
    </div>
  );
}
