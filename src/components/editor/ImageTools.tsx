import { useState } from "react";
import type { Editor } from "@tiptap/core";
import { Check, Copy, Download, ScanText, X, ZoomIn, ZoomOut } from "lucide-react";
import { api, dehydrateMarkdownAssets, isTauriRuntime } from "@/lib/tauri";
import { writeMarkdownToClipboard } from "@/components/editor/clipboard";

export function ImageTools({ editor, src, pos, t, close }: {
  editor: Editor; src: string; pos: number; t: (key: string) => string; close: () => void;
}) {
  const [zoom, setZoom] = useState(false);
  const [caption, setCaption] = useState<string>(editor.state.doc.nodeAt(pos)?.attrs.alt ?? "");
  const [busy, setBusy] = useState(false);
  const [text, setText] = useState("");
  const [status, setStatus] = useState<{ text: string; tone?: "warn" | "error" | "ok" } | null>(null);
  const [copied, setCopied] = useState(false);

  const filename = dehydrateMarkdownAssets(src).match(/^fleeting-asset:\/\/([a-f0-9]{16}\.[a-z]+)$/i)?.[1];

  async function recognize() {
    if (!filename || !isTauriRuntime()) return;
    setBusy(true);
    setStatus(null);
    try {
      const result = await api.recognizeAttachmentOcr(filename);
      setText(result.text);
      if (result.warning === "OCR_ZH_PACK_MISSING") {
        setStatus({ text: t("image.zhPackMissing"), tone: "warn" });
      } else if (!result.text) {
        setStatus({ text: t("image.none") });
      }
    } catch {
      setStatus({ text: t("image.failed"), tone: "error" });
    } finally {
      setBusy(false);
    }
  }

  function update(insert: boolean) {
    const node = editor.state.doc.nodeAt(pos);
    if (!node || node.attrs.src !== src || !editor.isEditable) {
      setStatus({ text: t("write.failed"), tone: "error" });
      return;
    }
    if (insert) {
      const paragraphs = text.split(/\r?\n/).map((line) => ({
        type: "paragraph",
        content: line ? [{ type: "text", text: line }] : [],
      }));
      editor.chain().focus().insertContentAt(pos + node.nodeSize, paragraphs).run();
    } else {
      editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, alt: caption }));
    }
    close();
  }

  return (
    <div className="image-tools">
      <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-4 py-2.5">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            className="modal-btn"
            aria-label={t("image.zoom")}
            data-tooltip={t("image.zoom")}
            onClick={() => setZoom((v) => !v)}
          >
            {zoom ? <ZoomOut size={14} /> : <ZoomIn size={14} />}
          </button>
          {filename && isTauriRuntime() && (
            <>
              <button
                type="button"
                className="modal-btn"
                onClick={() =>
                  void api.saveOriginal(filename)
                    .then((saved) => saved && setStatus({ text: t("editor.saved"), tone: "ok" }))
                    .catch(() => setStatus({ text: t("image.saveFailed"), tone: "error" }))
                }
              >
                <Download size={14} />
                <span>{t("image.save")}</span>
              </button>
              <button
                type="button"
                className="modal-btn"
                disabled={busy}
                onClick={() => void recognize()}
              >
                <ScanText size={14} />
                <span>{t(busy ? "image.busy" : "image.ocr")}</span>
              </button>
            </>
          )}
        </div>
        <button
          type="button"
          className="modal-icon-btn"
          aria-label={t("common.close")}
          data-shortcut="Esc"
          onClick={close}
        >
          <X size={15} />
        </button>
      </div>

      <div className="fleeting-scroll min-h-0 flex-1 overflow-auto bg-[var(--bg-canvas)] p-4 flex items-center justify-center">
        <img
          alt={caption}
          src={src}
          className={zoom ? "max-w-none rounded-lg" : "max-h-full max-w-full rounded-lg object-contain"}
        />
      </div>

      {editor.isEditable && (
        <div className="flex items-center gap-2 border-t border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-4 py-2.5">
          <input
            value={caption}
            onChange={(e) => setCaption(e.target.value)}
            placeholder={t("image.caption")}
            className="min-w-0 flex-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-1.5 text-[12.5px] text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
          />
          <button
            type="button"
            className="modal-btn modal-btn--primary"
            onClick={() => update(false)}
          >
            {t("image.apply")}
          </button>
        </div>
      )}

      {text && (
        <div className="space-y-2 border-t border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-4 py-3">
          <textarea
            rows={4}
            className="fleeting-scroll w-full resize-none rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-2.5 text-[13px] leading-relaxed text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
            aria-label={t("image.ocr")}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              className="modal-btn"
              onClick={() =>
                void writeMarkdownToClipboard(text).then(
                  () => {
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1600);
                  },
                  () => setStatus({ text: t("write.failed"), tone: "error" }),
                )
              }
            >
              {copied ? <Check size={14} /> : <Copy size={14} />}
              <span>{t(copied ? "write.copied" : "image.copy")}</span>
            </button>
            {editor.isEditable && (
              <button
                type="button"
                className="modal-btn modal-btn--primary"
                onClick={() => update(true)}
              >
                {t("image.insert")}
              </button>
            )}
          </div>
        </div>
      )}

      {status && (
        <div
          role="status"
          className="border-t border-[var(--border-subtle)] px-4 py-2 text-[12px]"
          style={{
            color:
              status.tone === "error"
                ? "var(--danger)"
                : status.tone === "warn"
                  ? "var(--text-primary)"
                  : status.tone === "ok"
                    ? "var(--success)"
                    : "var(--text-secondary)",
            background: status.tone === "warn" ? "var(--accent-soft)" : undefined,
          }}
        >
          {status.text}
        </div>
      )}
    </div>
  );
}
