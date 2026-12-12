import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useEditorState, type Editor } from "@tiptap/react";
import { ChevronUp, ChevronDown, Search, X } from "lucide-react";
import { reading, updateReading } from "./reading";
import { isDismissKey } from "@/lib/dismissShortcut";
import { isMac } from "@/lib/platform";

export function FindBar({ editor, request, t, onClose }: {
  editor: Editor; request: { term?: string }; t: (key: string) => string; onClose: () => void;
}) {
  const [query, setQuery] = useState(request.term ?? "");
  const composing = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const result = useEditorState({ editor, selector: ({ editor }) => {
    const data = reading.getState(editor.state);
    return { count: data?.count ?? 0, index: data?.index ?? 0 };
  } });
  const move = useCallback((term: string, index = 0) => {
    if (editor.isDestroyed) return;
    updateReading(editor, { term, index });
    editor.view.dom.querySelector(".current-hit")?.scrollIntoView({ block: "center", inline: "nearest" });
  }, [editor]);

  useLayoutEffect(() => {
    if (request.term !== undefined) {
      setQuery(request.term);
      move(request.term);
    }
    input.current?.focus();
    input.current?.select();
  }, [request, move]);

  const close = useCallback(() => {
    onClose();
    editor.view.focus();
  }, [editor, onClose]);
  useEffect(() => () => {
    if (!editor.isDestroyed) updateReading(editor, { term: "", index: 0 });
  }, [editor]);
  useEffect(() => {
    const dismiss = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !isDismissKey(event, isMac()) || composing.current ||
          editor.view.composing || document.querySelector("dialog[open]")) return;
      if (editor.view.dom.parentElement?.closest(".workspace-editor")?.querySelector(".write-float, [data-tag-menu]")) return;
      event.preventDefault();
      event.stopPropagation();
      close();
    };
    window.addEventListener("keydown", dismiss, true);
    return () => window.removeEventListener("keydown", dismiss, true);
  }, [close, editor]);

  return <div className="writing-strip find-strip" role="search">
    <Search aria-hidden="true" />
    <input ref={input} aria-label={t("write.find")} placeholder={t("write.find")} value={query}
      onCompositionStart={() => { composing.current = true; }}
      onCompositionEnd={e => { composing.current = false; move(e.currentTarget.value); }}
      onChange={e => { setQuery(e.target.value); if (!composing.current) move(e.target.value); }}
      onKeyDown={e => {
        if (composing.current || e.nativeEvent.isComposing || e.keyCode === 229) return;
        if (e.key === "Enter") { e.preventDefault(); move(query, result.index + (e.shiftKey ? -1 : 1)); }
      }} />
    <span aria-live="polite" data-empty={!!query && !result.count}>
      {query && (result.count ? (result.index + 1) + " / " + result.count : t("write.notFound"))}
    </span>
    <button aria-label={t("write.previous")} data-shortcut="Shift + Enter" disabled={!result.count}
      onMouseDown={e => e.preventDefault()} onClick={() => move(query, result.index - 1)}><ChevronUp /></button>
    <button aria-label={t("write.next")} data-shortcut="Enter" disabled={!result.count}
      onMouseDown={e => e.preventDefault()} onClick={() => move(query, result.index + 1)}><ChevronDown /></button>
    <button aria-label={t("common.close")} data-shortcut="Esc" onClick={close}><X /></button>
  </div>;
}
