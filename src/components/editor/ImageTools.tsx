import { useEffect, useRef, useState } from "react";
import type { Editor } from "@tiptap/core";
import { X, ZoomIn, ZoomOut } from "lucide-react";
import { api, dehydrateMarkdownAssets, isTauriRuntime } from "@/lib/tauri";
import { writeMarkdownToClipboard } from "./clipboard";

export function ImageTools({ editor, src, pos, t, close }: {
  editor: Editor; src: string; pos: number; t: (key: string) => string; close: () => void;
}) {
  const [zoom, setZoom] = useState(false);
  const [caption, setCaption] = useState<string>(editor.state.doc.nodeAt(pos)?.attrs.alt ?? "");
  const [busy, setBusy] = useState(false);
  const [text, setText] = useState("");
  const [status, setStatus] = useState("");
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);
  const filename = dehydrateMarkdownAssets(src).match(/^fleeting-asset:\/\/([a-f0-9]{16}\.[a-z]+)$/i)?.[1];
  async function recognize() {
    setBusy(true);
    setStatus("");
    const controller = new AbortController();
    abort.current = controller;
    try {
      const image = filename ? await api.readAttachmentDataUrl(filename) : src;
      const { recognizeImage } = await import("@/lib/ocr");
      const result = await recognizeImage(image, controller.signal);
      setText(result);
      if (!result) setStatus(t("image.none"));
    } catch { setStatus(t("image.failed")); }
    finally { setBusy(false); }
  }
  function update(insert: boolean) {
    const node = editor.state.doc.nodeAt(pos);
    if (!node || node.attrs.src !== src || !editor.isEditable) { setStatus(t("write.failed")); return; }
    if (insert) {
      const paragraphs = text.split(/\r?\n/).map(line => ({ type: "paragraph", content: line ? [{ type: "text", text: line }] : [] }));
      editor.chain().focus().insertContentAt(pos + node.nodeSize, paragraphs).run();
    } else {
      editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, alt: caption }));
    }
    close();
  }
  return <div className="image-tools">
    <div className="writing-strip">
      <button aria-label={t("image.zoom")} onClick={() => setZoom(!zoom)}>{zoom ? <ZoomOut /> : <ZoomIn />}</button>
      {filename && <button onClick={() => void api.saveOriginal(filename)
        .then(saved => saved && setStatus(t("editor.saved"))).catch(() => setStatus(t("image.saveFailed")))}>{t("image.save")}</button>}
      {(filename || !isTauriRuntime()) && <button disabled={busy} onClick={() => void recognize()}>{t(busy ? "image.busy" : "image.ocr")}</button>}
      <button className="ml-auto" aria-label={t("common.close")} data-shortcut="Esc" onClick={close}><X /></button>
    </div>
    <div className="min-h-0 flex-1 overflow-auto">
      <img alt={caption} src={src} className={zoom ? "max-w-none" : "h-full w-full object-contain"} />
    </div>
    {editor.isEditable && <div className="writing-strip">
      <input value={caption} onChange={e => setCaption(e.target.value)} placeholder={t("image.caption")} className="min-w-0 flex-1" />
      <button onClick={() => update(false)}>{t("image.apply")}</button>
    </div>}
    {text && <>
      <textarea rows={4} className="min-h-10 resize-none p-2 text-sm" aria-label={t("image.ocr")} value={text} onChange={e => setText(e.target.value)} />
      <div className="writing-strip">
        <button onClick={() => void writeMarkdownToClipboard(text).then(() => setStatus(t("write.copied")), () => setStatus(t("write.failed")))}>{t("image.copy")}</button>
        {editor.isEditable && <button onClick={() => update(true)}>{t("image.insert")}</button>}
      </div>
    </>}
    {status && <div className="p-2 text-xs" role="status">{status}</div>}
  </div>;
}
