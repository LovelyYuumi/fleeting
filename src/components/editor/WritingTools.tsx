import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useEditorState, type Editor } from "@tiptap/react";
import {
  Bold, ClipboardCopy, Highlighter, Link2, ListPlus, MessageSquarePlus, Search, Trash2, X,
  Heading2, CheckSquare, Quote, Code2, Table2, FileText, Sparkle, CircleCheck, CircleHelp,
  TriangleAlert, CornerDownLeft, Text, Italic, ExternalLink, Unlink, type LucideIcon,
} from "lucide-react";
import { closeHistory } from "@tiptap/pm/history";
import { panelPosition } from "./writingPanel";
import { ContextTools } from "./ContextTools";
import { useModalDialog } from "@/lib/dialogDismiss";
import { api, dehydrateMarkdownAssets, hydrateMarkdownAssets, isTauriRuntime } from "@/lib/tauri";
import { useWorkspacePrefsStore } from "@/stores/useWorkspacePrefsStore";
import { formatAccelerator } from "@/lib/platform";
import type { LanguageCode, SearchResult, UserTemplate } from "@/types";
import { blockKind, blockNames, kinds, markBlock, removeBlock, updateReading } from "./reading";
import { fillTemplate, slashQuery, webLink } from "./formatting";
import { serializeMarkdownSelection } from "./clipboard";

const blockIcons = { key: Sparkle, decision: CircleCheck, warning: TriangleAlert, question: CircleHelp };
type Tool = { name: string; icon?: LucideIcon; link?: boolean; keywords?: string; tone?: string; run: () => void };
type Props = {
  editor: Editor; language: LanguageCode; t: (key: string) => string;
  compact: boolean; editable: boolean; find: () => void; copy: () => void;
  pen: boolean; setPen: (enabled: boolean) => void;
  editLinkRequest?: number;
};

export function WritingTools({ editor, t, language, editable, compact, find, copy, pen, setPen, editLinkRequest }: Props) {
  const [blocksOnly, setBlocksOnly] = useState(false);
  const [menu, setMenu] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [index, setIndex] = useState(0);
  const [composing, setComposing] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [dialog, setDialog] = useState<"link" | "template" | null>(null);
  const [value, setValue] = useState("");
  const [matches, setMatches] = useState<SearchResult[]>([]);
  const templates = useWorkspacePrefsStore((s) => s.templates);
  const persistTemplates = useWorkspacePrefsStore((s) => s.setTemplates);
  const [feedback, setFeedback] = useState("");
  const [confirmRemove, setConfirmRemove] = useState<number | null>(null);
  const pendingSlash = useRef<{ from: number; to: number } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const modal = useRef<HTMLDialogElement>(null);
  const popover = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const anchor = useRef<HTMLButtonElement>(null);
  const close = () => { setDismissed(true); setMenu(false); };

  useModalDialog(modal, !!dialog, () => {
    setDialog(null);
    if (!editor.isDestroyed) editor.view.focus();
  });

  useEffect(() => {
    if (dialog) {
      input.current?.focus();
      input.current?.select();
    }
  }, [dialog]);

  const lastEditRequest = useRef(editLinkRequest ?? 0);
  useEffect(() => {
    if (editLinkRequest && editLinkRequest !== lastEditRequest.current) {
      lastEditRequest.current = editLinkRequest;
      open("link");
    }
  }, [editLinkRequest]);

  const snapshot = useEditorState({
    editor,
    selector: ({ editor: ed }) => {
      const { $from, $to, from, to, empty } = ed.state.selection;
      const atLineEnd = $from.parent.type.name === "paragraph" && $from.parentOffset === $from.parent.content.size;
      return {
        from,
        to,
        text: !empty && $from.depth > 0 && $to.depth > 0 && ed.isFocused,
        slash: ed.isFocused && empty && atLineEnd && $from.depth === 1 ? slashQuery($from.parent.textContent) : undefined,
        block: $from.depth ? blockKind($from.node(1)) : undefined,
        bold: ed.isActive("bold"),
        italic: ed.isActive("italic"),
        table: !compact && ed.isActive("table"),
        code: ed.isActive("codeBlock"),
        lang: ed.getAttributes("codeBlock").language ?? "",
      };
    },
  });

  const { from, to, text, slash, table, code, lang } = snapshot;
  const slashOpen = slash !== undefined && !dismissed && !menu;
  const selection = text && !code && !dragging && !dismissed && !menu && !compact;

  useEffect(() => { setDismissed(false); setIndex(0); setMenu(false); }, [from, to]);

  useEffect(() => {
    updateReading(editor, { foldLabel: t("write.fold"), summary: t("write.summary") });
    const dom = editor.view.dom;
    const start = () => setComposing(true);
    const end = () => setComposing(false);
    const down = () => { setDragging(true); close(); };
    const up = () => setDragging(false);
    dom.addEventListener("compositionstart", start);
    dom.addEventListener("compositionend", end);
    dom.addEventListener("pointerdown", down);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    return () => {
      dom.removeEventListener("compositionstart", start);
      dom.removeEventListener("compositionend", end);
      dom.removeEventListener("pointerdown", down);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
  }, [editor, t]);

  useEffect(() => {
    if (!feedback) return;
    const id = setTimeout(() => setFeedback(""), 2400);
    return () => clearTimeout(id);
  }, [feedback]);

  useEffect(() => {
    setMatches([]);
    if (dialog !== "link" || !isTauriRuntime() || webLink(value.trim())) return;
    let current = true;
    const timer = setTimeout(() => {
      const query = value.trim();
      const fetchMatches = query
        ? api.searchNotes(query, 12)
        : api.listNotes({ view: "all" }).then((notes) => notes.slice(0, 12).map((n) => ({ ...n, score: 0 })));
      void fetchMatches
        .then((rows) => { if (current) setMatches(rows); })
        .catch(() => { if (current) setFeedback(t("list.failed")); });
    }, 120);
    return () => { current = false; clearTimeout(timer); };
  }, [dialog, value, t]);

  const open = (mode: "link" | "template") => {
    close();
    setConfirmRemove(null);
    const current = editor.getAttributes("link").href;
    setValue(mode === "link" && typeof current === "string" ? current : "");
    pendingSlash.current = mode === "link" && slashOpen ? { from: from - slash.length - 1, to: from } : null;
    setDialog(mode);
  };

  const blockTools: Tool[] = kinds.map((kind) => {
    const title = blockNames[kind][language === "zh-CN" ? 0 : 1];
    return {
      name: title,
      icon: blockIcons[kind],
      tone: kind,
      keywords: blockNames[kind].join(" ") + " " + kind,
      run: () => markBlock(editor, title),
    };
  });
  if (snapshot.block) blockTools.push({ name: t("write.turnBack"), icon: Text, run: () => removeBlock(editor) });

  const insertTemplate = (md: string) => {
    editor.chain().focus().insertContent(hydrateMarkdownAssets(fillTemplate(md)), { contentType: "markdown" }).run();
  };

  const tools: Tool[] = [
    ...(!code && !table ? blockTools : []),
    { name: t("tips.heading"), icon: Heading2, keywords: "heading h2 标题", run: () => editor.chain().focus().toggleHeading({ level: 2 }).run() },
    { name: t("editor.taskList"), icon: CheckSquare, keywords: "task todo 待办", run: () => editor.chain().focus().toggleTaskList().run() },
    { name: t("editor.quote"), icon: Quote, keywords: "quote 引用", run: () => editor.chain().focus().toggleBlockquote().run() },
    { name: t("editor.codeBlock"), icon: Code2, keywords: "code 代码", run: () => editor.chain().focus().toggleCodeBlock().run() },
    ...(!compact ? [{ name: t("write.table"), icon: Table2, keywords: "table 表格", run: () => editor.chain().focus().insertTable({ rows: 3, cols: 3 }).run() }] : []),
    { name: t("write.link"), icon: Link2, link: true, keywords: "link 链接", run: () => open("link") },
    ...["meeting", "book", "daily"].map((id) => ({
      name: t("write." + id),
      keywords: id + " template 模板",
      run: () => insertTemplate(t("write." + id + "Body")),
    })),
    ...templates.map((item) => ({
      name: item.name,
      keywords: "template 模板",
      run: () => insertTemplate(item.body),
    })),
  ];

  if (menu) {
    tools.push({ name: t(pen ? "write.disablePen" : "write.enablePen"), run: () => setPen(!pen) });
    if (from !== to) tools.push({ name: t("write.template"), run: () => open("template") });
    if (templates.length) tools.push({ name: t("write.manage"), run: () => open("template") });
  }

  const items = menu && blocksOnly
    ? blockTools
    : slashOpen
      ? tools.filter((x) => (x.name + " " + x.keywords).toLowerCase().includes(slash.toLowerCase()))
      : tools;
  const show = editable && !composing && !dialog && (menu || (slashOpen && items.length > 0) || selection);

  const choose = (tool: Tool) => {
    if (!editor.isEditable) return;
    close();
    if (slashOpen && !tool.link) {
      const tr = closeHistory(editor.state.tr).delete(from - slash.length - 1, from);
      editor.view.dispatch(tr);
    }
    tool.run();
  };

  useLayoutEffect(() => {
    if (!show || !popover.current) return;
    const panel = popover.current;
    const a = menu && !blocksOnly ? anchor.current!.getBoundingClientRect() : editor.view.coordsAtPos(from);
    const b = selection || (menu && blocksOnly) ? editor.view.coordsAtPos(to) : a;
    panel.style.maxHeight = "";
    const { width, height } = panel.getBoundingClientRect();
    const footerTop = root.current?.closest(".writing-footer")?.getBoundingClientRect().top ?? innerHeight;
    const placement = panelPosition(
      a,
      b,
      width,
      height,
      { width: innerWidth, height: footerTop },
      selection || (menu && blocksOnly),
    );
    panel.style.left = placement.left + "px";
    panel.style.top = placement.top + "px";
    panel.style.maxHeight = placement.maxHeight + "px";
    const outside = (e: Event) => {
      if (!root.current?.contains(e.target as Node) ||
          (e.target instanceof Element && e.target.closest('[role="combobox"]'))) close();
    };
    const key = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229 || editor.view.composing || document.querySelector("dialog[open]")) return;
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); return; }
      if (selection) return;
      if (e.key === "Tab" || (!root.current?.contains(e.target as Node) && !editor.isFocused)) {
        close();
        return;
      }
      if (["ArrowDown", "ArrowUp", "Enter"].includes(e.key) && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        e.stopPropagation();
        if (e.key === "Enter") choose(items[index] ?? items[0]);
        else setIndex((index + (e.key === "ArrowUp" ? -1 : 1) + items.length) % items.length);
      }
    };
    window.addEventListener("keydown", key, true);
    window.addEventListener("pointerdown", outside, true);
    window.addEventListener("resize", close);
    document.addEventListener("scroll", outside, true);
    return () => {
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("resize", close);
      document.removeEventListener("scroll", outside, true);
    };
  });

  useEffect(() => {
    popover.current?.querySelector("[data-current=true]")?.scrollIntoView({ block: "nearest" });
  }, [index]);

  const link = (href: string, label: string) => {
    const chain = editor.chain().focus();
    if (pendingSlash.current) chain.command(({ tr }) => { closeHistory(tr); return true; }).deleteRange(pendingSlash.current);
    if (!pendingSlash.current && editor.state.selection.empty && editor.isActive("link")) {
      chain.extendMarkRange("link").setLink({ href }).run();
    } else if (editor.state.selection.empty) {
      chain.insertContent({
        type: "text",
        text: label,
        marks: [{ type: "link", attrs: { href } }],
      }).run();
    } else {
      chain.setLink({ href }).run();
    }
    setDialog(null);
  };

  const saveTemplates = async (next: UserTemplate[]) => {
    try {
      await persistTemplates(next);
      setDialog(null);
    } catch {
      setFeedback(t("write.failed"));
    }
  };

  const href = dialog === "link" ? webLink(value.trim()) : null;

  return (
    <div ref={root} className="writing-tools">
      {editable && (
        <button
          type="button"
          ref={anchor}
          aria-label={t("write.insert")}
          data-shortcut="/"
          aria-expanded={menu}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => { setBlocksOnly(false); setIndex(0); setMenu(!menu); }}
        >
          <ListPlus />
        </button>
      )}
      {!compact && (
        <button
          type="button"
          aria-label={t("write.find")}
          data-shortcut={formatAccelerator("CmdOrCtrl+Shift+F")}
          onClick={find}
        >
          <Search />
        </button>
      )}
      {show && (
        <div
          ref={popover}
          onMouseDown={(e) => e.preventDefault()}
          className={"write-float " + (selection ? "write-selection" : "write-list fleeting-scroll")}
        >
          {selection ? (
            <>
              <button aria-label={t("editor.bold")} aria-pressed={snapshot.bold} onClick={() => { editor.chain().focus().toggleBold().run(); close(); }}><Bold /></button>
              <button aria-label={t("editor.italic")} aria-pressed={snapshot.italic} onClick={() => { editor.chain().focus().toggleItalic().run(); close(); }}><Italic /></button>
              <button aria-label={t("write.pen")} aria-pressed={pen && snapshot.bold} data-hint={t("write.penHint")} onClick={() => { setPen(true); editor.chain().focus().setBold().run(); close(); }}><Highlighter /></button>
              <span aria-hidden="true" className="tool-divider" />
              {!table && <button aria-label={t("write.block")} onClick={() => { setBlocksOnly(true); setMenu(true); }}><MessageSquarePlus /></button>}
              <button aria-label={t("write.link")} onClick={() => open("link")}><Link2 /></button>
              <button aria-label={t("editor.copyMarkdown")} onClick={() => { close(); copy(); }}><ClipboardCopy /></button>
            </>
          ) : (
            items.map((item, i) => {
              const Icon = item.icon ?? FileText;
              return (
                <button
                  key={i}
                  data-current={i === index}
                  onPointerMove={() => setIndex(i)}
                  onClick={() => choose(item)}
                >
                  <span className={"tool-glyph " + (item.tone ? "tone-" + item.tone : "")}><Icon /></span>
                  <span className="truncate">{item.name}</span>
                  {i === index && <CornerDownLeft className="ml-auto opacity-60" aria-hidden="true" />}
                </button>
              );
            })
          )}
        </div>
      )}
      {editable && (table || code) && (
        <ContextTools editor={editor} table={table} language={lang} t={t} feedback={setFeedback} />
      )}
      {feedback && <div role="status" className="write-status">{feedback}</div>}

      <dialog
        className="w-[460px] overflow-hidden"
        ref={modal}
        {...({ closedby: "any" } as Record<string, string>)}
        aria-label={t(dialog === "link" ? "write.link" : "write.template")}
      >
        <div className="flex max-h-[75vh] flex-col">
          <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-5 py-3.5">
            <h2 className="text-[14.5px] font-semibold text-[var(--text-primary)]">
              {t(dialog === "link" ? "write.link" : "write.manage")}
            </h2>
            <button
              type="button"
              className="modal-icon-btn"
              aria-label={t("common.close")}
              data-shortcut="Esc"
              onClick={() => setDialog(null)}
            >
              <X size={15} />
            </button>
          </div>

          <div className="border-b border-[var(--border-subtle)] px-4 py-3">
            {dialog && (
              <input
                ref={input}
                autoFocus
                value={value}
                onKeyDown={(e) => {
                  if (e.key !== "Enter" || e.nativeEvent.isComposing || e.keyCode === 229) return;
                  if (href) link(href, value.trim());
                  else if (dialog === "link" && matches[0] && value.trim()) {
                    link("./note-" + matches[0].id + ".md", matches[0].title || t("list.untitled"));
                  }
                }}
                placeholder={t(dialog === "link" ? "write.linkHint" : "write.name")}
                onChange={(e) => setValue(e.target.value)}
                className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-[13px] text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
              />
            )}
          </div>

          <div className="fleeting-scroll flex-1 space-y-1 overflow-y-auto p-2.5 text-[13px]">
            {dialog === "link" ? (
              <>
                {href && (
                  <button
                    type="button"
                    onClick={() => link(href, value.trim())}
                    className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left font-medium text-[var(--accent)] hover:bg-[var(--accent-soft)]"
                  >
                    <ExternalLink size={14} className="shrink-0" />
                    <span className="truncate">{t("write.openLink")} · {value}</span>
                  </button>
                )}
                {editor.isActive("link") && (
                  <button
                    type="button"
                    onClick={() => {
                      editor.chain().focus().extendMarkRange("link").unsetLink().run();
                      setDialog(null);
                    }}
                    className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-[var(--danger)] hover:bg-[var(--danger-soft)]"
                  >
                    <Unlink size={14} className="shrink-0" />
                    <span>{t("write.unlink")}</span>
                  </button>
                )}
                {matches.length > 0 ? (
                  matches.map((row) => (
                    <button
                      key={row.id}
                      type="button"
                      onClick={() => link("./note-" + row.id + ".md", row.title || t("list.untitled"))}
                      className="flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-left transition-colors hover:bg-[var(--bg-hover)]"
                    >
                      <span className="flex min-w-0 items-center gap-2.5 font-medium text-[var(--text-primary)]">
                        <FileText size={14} className="shrink-0 text-[var(--text-muted)]" />
                        <span className="truncate">{row.title || t("list.untitled")}</span>
                      </span>
                      <span className="shrink-0 text-[11px] tabular-nums text-[var(--text-muted)]">
                        {new Date(row.updatedAt).toLocaleDateString()}
                      </span>
                    </button>
                  ))
                ) : (
                  !href && (
                    <p className="py-6 text-center text-[12.5px] text-[var(--text-muted)]">
                      {t("write.linkSearchEmpty")}
                    </p>
                  )
                )}
              </>
            ) : (
              <>
                <div className="px-1 pb-2">
                  <button
                    type="button"
                    disabled={!value.trim() || from === to}
                    onClick={() => {
                      const body = serializeMarkdownSelection(editor.state.selection, editor.markdown!);
                      if (body) void saveTemplates([...templates, { name: value.trim(), body: dehydrateMarkdownAssets(body) }]);
                    }}
                    className="modal-btn modal-btn--primary w-full justify-center"
                  >
                    {t("write.template")}
                  </button>
                </div>
                {templates.length > 0 && (
                  <div className="space-y-1 border-t border-[var(--border-subtle)] pt-2">
                    {templates.map((item, i) => (
                      <div key={i} className="flex items-center justify-between gap-2 rounded-lg px-3 py-2 hover:bg-[var(--bg-hover)]">
                        <span className="flex min-w-0 items-center gap-2 text-[var(--text-primary)]">
                          <FileText size={14} className="shrink-0 text-[var(--text-muted)]" />
                          <span className="truncate font-medium">{item.name}</span>
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            if (confirmRemove === i) void saveTemplates(templates.filter((_, j) => i !== j));
                            else setConfirmRemove(i);
                          }}
                          className="inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-[11.5px] font-medium"
                          style={{
                            color: confirmRemove === i ? "var(--on-danger)" : "var(--danger)",
                            background: confirmRemove === i ? "var(--danger)" : "var(--danger-soft)",
                          }}
                        >
                          <Trash2 size={12} />
                          <span>{t(confirmRemove === i ? "common.confirm" : "write.remove")}</span>
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </dialog>
    </div>
  );
}
