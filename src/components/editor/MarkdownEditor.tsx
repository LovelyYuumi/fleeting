import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import { Extension, type Editor } from "@tiptap/core";
import { EditorContent, useEditor, useEditorState } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Bold from "@tiptap/extension-bold";
import TaskList from "@tiptap/extension-task-list";
import TaskItem from "@tiptap/extension-task-item";
import Placeholder from "@tiptap/extension-placeholder";
import { Markdown } from "@tiptap/markdown";
import type { EditorView } from "@tiptap/pm/view";
import {
  Bold as BoldIcon,
  CheckSquare,
  ClipboardCopy,
  Code2,
  Hash,
  Heading2,
  ImagePlus,
  Italic,
  Quote,
} from "lucide-react";
import {
  COPY_MARKDOWN_ACCELERATOR,
  handleEditorCopy,
  isCopyMarkdownShortcut,
  serializeMarkdownSelection,
  writeMarkdownToClipboard,
} from "./clipboard";
import { TagHighlightExtension } from "./tagHighlightExtension";
import {
  api,
  dehydrateMarkdownAssets,
  hydrateMarkdownAssets,
  isTauriRuntime,
  resolveAssetUrl,
} from "@/lib/tauri";
import { ImageTools } from "./ImageTools";
import { WritingTools } from "./WritingTools";
import { FindBar } from "./FindBar";
import { annotations, jumpTo, Reading, updateReading } from "./reading";
import { MarkdownImage, pastedTable, richFormats, webLink } from "./formatting";
import { useModalDialog } from "@/lib/dialogDismiss";
import { formatAccelerator, isMac } from "@/lib/platform";
import { translate } from "@/i18n";
import type { LanguageCode, TagCount } from "@/types";

/**
 * Custom Bold extension that binds Mod-Shift-b instead of Mod-b,
 * leaving Cmd/Ctrl+B free for Left Sidebar toggle per Fleeting shortcut spec.
 */
const FleetingBold = Bold.extend({
  addKeyboardShortcuts() {
    return {
      "Mod-Shift-b": () => this.editor.commands.toggleBold(),
      "Mod-Shift-B": () => this.editor.commands.toggleBold(),
    };
  },
});

const FleetingFormattingShortcuts = Extension.create({
  name: "fleetingFormattingShortcuts",
  addKeyboardShortcuts() {
    return {
      "Mod-Shift-t": () => this.editor.commands.toggleTaskList(),
      "Mod-Shift-T": () => this.editor.commands.toggleTaskList(),
      "Mod-Alt-c": () => this.editor.commands.toggleCodeBlock(),
      "Mod-Alt-C": () => this.editor.commands.toggleCodeBlock(),
      "Mod-1": () => this.editor.commands.toggleHeading({ level: 1 }),
      "Mod-2": () => this.editor.commands.toggleHeading({ level: 2 }),
      "Mod-3": () => this.editor.commands.toggleHeading({ level: 3 }),
    };
  },
});

export interface ReadingPosition { from: number; to: number; scroll: number }
export interface MarkdownEditorHandle {
  find: (term?: string) => void;
  annotations: () => ReturnType<typeof annotations>;
  jump: (pos: number) => void;
  task: (ordinal: number, count: number) => boolean;
  position: () => ReadingPosition | undefined;
  restore: (position: ReadingPosition) => void;
  focus: (pos?: "start" | "end") => void;
  getMarkdown: () => string;
  setMarkdown: (md: string) => void;
  scrollToHeading: (headingIndex: number) => void;
  hasPendingUpdateWork: () => boolean;
}

interface MarkdownEditorProps {
  /** Stable identifier (e.g. noteId or "quick") — changing it reloads content cleanly */
  docKey: string;
  /** External Markdown content; changes from external sync/revisions update editor */
  contentMd: string;
  placeholder: string;
  editable?: boolean;
  compact?: boolean;
  showToolbar?: boolean;
  availableTags?: TagCount[];
  language: LanguageCode;
  autoFocus?: boolean;
  onChange?: (markdown: string) => void;
  onDraft?: (read: () => string) => void;
  onSubmitShortcut?: () => void;
  onLink?: (id: string) => void;
  footerRight?: React.ReactNode;
}

interface TagSuggestionState {
  active: boolean;
  query: string;
  from: number;
  to: number;
  selectedIndex: number;
}

export const MarkdownEditor = forwardRef<MarkdownEditorHandle, MarkdownEditorProps>(
  function MarkdownEditor(
    {
      docKey,
      contentMd,
      placeholder,
      editable = true,
      compact = false,
      showToolbar = true,
      availableTags = [],
      language,
      autoFocus = false,
      onChange,
      onDraft,
      onSubmitShortcut,
      onLink,
      footerRight,
    },
    ref
  ) {
    const t = useCallback((k: string) => translate(language, k), [language]);
    const [find, setFind] = useState<{term?: string} | null>(null);
    const [pen, setPen] = useState(() => {
      try { return localStorage.getItem("fleeting.pen") === "true"; } catch { return false; }
    });
    useEffect(() => {
      const sync = (e: StorageEvent) => { if (e.key === "fleeting.pen") setPen(e.newValue === "true"); };
      window.addEventListener("storage", sync);
      return () => window.removeEventListener("storage", sync);
    }, []);
    const linkHandler = useRef(onLink);
    linkHandler.current = onLink;
    const fileInputRef = useRef<HTMLInputElement | null>(null);
    const imagePickerOpen = useRef(false);
    const pendingImages = useRef(0);
    const [uploading, setUploading] = useState(false);
    const [imageFailed, setImageFailed] = useState(false);
    const anchors = useRef(new Set<{ pos: number }>());
    const imagePos = useRef(0);
    const lightboxRef = useRef<HTMLDialogElement | null>(null);
    const [lightboxSrc, setLightboxSrc] = useState<string | null>(null);
    const [copyStatus, setCopyStatus] = useState<
      "editor.copyMarkdownSuccess" | "editor.copyMarkdownFailed" | null
    >(null);
    const copyStatusTimer = useRef<number | undefined>(undefined);

    useEffect(() => () => window.clearTimeout(copyStatusTimer.current), []);

    const usesNativeClipboard = isTauriRuntime() && isMac();
    const showCopyStatus = useCallback((success: boolean) => {
      setCopyStatus(success ? "editor.copyMarkdownSuccess" : "editor.copyMarkdownFailed");
      window.clearTimeout(copyStatusTimer.current);
      copyStatusTimer.current = window.setTimeout(() => setCopyStatus(null), 2400);
    }, []);

    const onEditorCopy = (view: EditorView, event: ClipboardEvent) => handleEditorCopy(
      view, event, usesNativeClipboard ? {
        write: api.writeEditorClipboard,
        onError: () => { if (!view.isDestroyed) showCopyStatus(false); },
      } : undefined,
    );

    const copySelectedMarkdown = useCallback(async (ed: Editor) => {
      if (!ed.markdown || ed.state.selection.empty) return;
      try {
        const markdown = serializeMarkdownSelection(ed.state.selection, ed.markdown);
        if (!markdown) return;
        if (usesNativeClipboard) await api.writeEditorClipboard(markdown, null);
        else await writeMarkdownToClipboard(markdown);
        if (!ed.isDestroyed) showCopyStatus(true);
      } catch {
        if (!ed.isDestroyed) showCopyStatus(false);
      }
    }, [showCopyStatus, usesNativeClipboard]);

    const liveEditor = useRef<Editor | null>(null);
    const lastEmittedMdRef = useRef<string>(contentMd);
    const lastDocKeyRef = useRef<string>(docKey);
    const onDraftRef = useRef(onDraft);
    onDraftRef.current = onDraft;
    const onChangeRef = useRef(onChange);
    const onSubmitRef = useRef(onSubmitShortcut);
    onChangeRef.current = onChange;
    onSubmitRef.current = onSubmitShortcut;

    const [tagMenu, setTagMenu] = useState<TagSuggestionState>({
      active: false,
      query: "",
      from: 0,
      to: 0,
      selectedIndex: 0,
    });

    const filteredTags = useMemo(() => {
      if (!tagMenu.active) return [];
      const q = tagMenu.query.toLowerCase();
      return availableTags
        .filter((tItem) => tItem.count > 0 && tItem.name.toLowerCase() !== q && tItem.name.toLowerCase().includes(q))
        .slice(0, 8);
    }, [availableTags, tagMenu.active, tagMenu.query]);

    useModalDialog(lightboxRef, Boolean(lightboxSrc), () => setLightboxSrc(null));

    useEffect(() => {
      const input = fileInputRef.current;
      if (!input) return;
      const closePicker = () => { imagePickerOpen.current = false; };
      input.addEventListener("cancel", closePicker);
      return () => {
        input.removeEventListener("cancel", closePicker);
        closePicker();
      };
    }, [editable, showToolbar]);

    const uploadImage = useCallback(async (file: File, insert: (src: string) => void) => {
      pendingImages.current++;
      setUploading(true);
      setImageFailed(false);
      try {
        if (!file.size || file.size > 25 * 1024 * 1024) throw new Error("Image size");
        if (isTauriRuntime()) {
          const bytes = Array.from(new Uint8Array(await file.arrayBuffer()));
          const info = await api.saveImageAttachment(bytes, file.type || "image/png");
          insert(resolveAssetUrl(info.assetUri));
        } else {
          insert(URL.createObjectURL(file));
        }
      } catch {
        setImageFailed(true);
      } finally {
        pendingImages.current--;
        if (!pendingImages.current) setUploading(false);
      }
    }, []);

    const insertUploadedImage = async (view: EditorView, file: File, alt: string) => {
      if (!view.editable) return;
      const anchor = { pos: view.state.selection.from };
      anchors.current.add(anchor);
      try {
        await uploadImage(file, (src) => {
          if (view.isDestroyed || !view.editable) throw new Error("Editor unavailable");
          const node = view.state.schema.nodes.image.create({ src, alt });
          const tr = view.state.tr.replaceRangeWith(anchor.pos, anchor.pos, node);
          if (!tr.docChanged) throw new Error("Image position unavailable");
          view.dispatch(tr);
        });
      } finally {
        anchors.current.delete(anchor);
      }
    };

    const editor = useEditor({
      extensions: [
        StarterKit.configure({
          bold: false,
          heading: { levels: [1, 2, 3, 4] },
          codeBlock: false,
          link: {
            openOnClick: false,
            autolink: true,
          },
        }),
        Reading,
        ...richFormats,
        FleetingBold,
        FleetingFormattingShortcuts,
        TaskList,
        TaskItem.configure({ nested: true }),
        MarkdownImage.configure({
          allowBase64: true,
          inline: false,
        }),
        Placeholder.configure({
          placeholder,
        }),
        Markdown.configure({
          markedOptions: {
            gfm: true,
            breaks: true,
          },
        }),
        TagHighlightExtension,
      ],
      editable,
      content: hydrateMarkdownAssets(contentMd),
      contentType: "markdown",
      autofocus: autoFocus ? "end" : false,
      editorProps: {
        attributes: {
          class: "min-h-full focus:outline-none",
          spellcheck: "false",
        },
        handleDOMEvents: {
          copy: onEditorCopy,
          cut: onEditorCopy,
          keydown(view, event): boolean {
            if (view.composing || !isCopyMarkdownShortcut(event)) return false;
            event.preventDefault();
            if (liveEditor.current) void copySelectedMarkdown(liveEditor.current);
            return true;
          },
        },
        handleKeyDown(_view, event) {
          // Cmd/Ctrl + Enter submit (Quick Capture)
          if (!event.isComposing && !_view.composing && (event.metaKey || event.ctrlKey) && event.key === "Enter" && onSubmitRef.current) {
            event.preventDefault();
            onSubmitRef.current();
            return true;
          }
          return false;
        },
        handlePaste(view, event) {
          const text = event.clipboardData?.getData("text/plain") ?? "";
          const ed = liveEditor.current;
          if (ed && !ed.isActive("codeBlock")) {
            const href = webLink(text);
            if (!view.state.selection.empty && href) return ed.commands.setLink({ href });
            if (!ed.isActive("table") && !event.clipboardData?.getData("text/html")) {
              const grid = pastedTable(text);
              if (grid) return ed.commands.insertContent(grid);
            }
          }
          const items = event.clipboardData?.items;
          if (!items) return false;
          for (const item of Array.from(items)) {
            if (item.type.startsWith("image/")) {
              const file = item.getAsFile();
              if (!file) continue;
              event.preventDefault();
              void insertUploadedImage(view, file, "image");
              return true;
            }
          }
          return false;
        },
        handleDrop(view, event) {
          const files = event.dataTransfer?.files;
          if (!files || files.length === 0) return false;
          const imgFiles = Array.from(files).filter((f) => f.type.startsWith("image/"));
          if (imgFiles.length === 0) return false;
          event.preventDefault();
          for (const file of imgFiles) {
            void insertUploadedImage(view, file, file.name);
          }
          return true;
        },
      },
      onTransaction({ transaction }) {
        for (const anchor of anchors.current) anchor.pos = transaction.mapping.map(anchor.pos, -1);
      },
      onUpdate({ editor: ed }) {
        // Capture the immutable document now, serialize only the version that reaches a save.
        const doc = ed.state.doc;
        const manager = ed.markdown!;
        const read = () => dehydrateMarkdownAssets(manager.serialize(doc.toJSON()));
        if (onDraftRef.current) {
          onDraftRef.current(read);
        } else {
          const md = read();
          lastEmittedMdRef.current = md;
          onChangeRef.current?.(md);
        }

        // Detect `#query` right before cursor for tag autocomplete
        const { from } = ed.state.selection;
        const textBefore = ed.state.doc.textBetween(Math.max(0, from - 40), from, "\n", "\0");
        const match = textBefore.match(/(?:^|\s)#([A-Za-z0-9_\-\/\u4e00-\u9fff]*)$/);
        if (match) {
          const query = match[1];
          const hashStart = from - query.length - 1;
          setTagMenu({
            active: true,
            query,
            from: hashStart,
            to: from,
            selectedIndex: 0,
          });
        } else {
          setTagMenu((prev) => (prev.active ? { ...prev, active: false } : prev));
        }
      },
    });

    liveEditor.current = editor;
    const format = useEditorState({
      editor,
      selector: ({ editor }) => editor && ({
        selection: !editor.state.selection.empty,
        heading: editor.isActive("heading", { level: 2 }),
        bold: editor.isActive("bold"), italic: editor.isActive("italic"),
        taskList: editor.isActive("taskList"), blockquote: editor.isActive("blockquote"),
        codeBlock: editor.isActive("codeBlock"),
      }),
    });
    const hasCopySelection = format?.selection;

    // Update editable prop dynamically (e.g. Trash notes are read-only)
    useEffect(() => {
      if (editor && editor.isEditable !== editable) {
        editor.setEditable(editable, false);
      }
    }, [editor, editable]);

    // Sync external content changes (note switch, revision restore, cross-window sync)
    useEffect(() => {
      if (!editor) return;
      const docChanged = lastDocKeyRef.current !== docKey;
      const externalChanged = contentMd !== lastEmittedMdRef.current;

      if (docChanged || externalChanged) {
        lastDocKeyRef.current = docKey;
        lastEmittedMdRef.current = contentMd;
        editor.commands.setContent(hydrateMarkdownAssets(contentMd), {
          contentType: "markdown",
          emitUpdate: false,
        });
        setTagMenu((prev) => (prev.active ? { ...prev, active: false } : prev));
      }
    }, [editor, docKey, contentMd]);

    const applyTagSuggestion = useCallback(
      (tagName: string) => {
        if (!editor) return;
        editor
          .chain()
          .focus()
          .command(({ tr }) => {
            tr.insertText(`#${tagName} `, tagMenu.from, tagMenu.to);
            return true;
          })
          .run();
        setTagMenu((prev) => ({ ...prev, active: false }));
      },
      [editor, tagMenu.from, tagMenu.to]
    );

    useEffect(() => {
      if (tagMenu.active) editor?.view.dom.closest(".fleeting-editor")?.parentElement
        ?.querySelector("[data-tag-menu] [data-current=true]")?.scrollIntoView({ block: "nearest" });
    }, [editor, tagMenu.active, tagMenu.selectedIndex]);

    // Handle keyboard navigation when tag autocomplete popup is open
    useEffect(() => {
      if (!tagMenu.active || filteredTags.length === 0) return;
      const onKeyDown = (e: KeyboardEvent) => {
        if (e.isComposing || e.keyCode === 229 || editor?.view.composing || !editor?.isFocused || document.querySelector("dialog[open]")) return;
        if (e.key === "ArrowDown") {
          e.preventDefault();
          setTagMenu((prev) => ({
            ...prev,
            selectedIndex: (prev.selectedIndex + 1) % filteredTags.length,
          }));
        } else if (e.key === "ArrowUp") {
          e.preventDefault();
          setTagMenu((prev) => ({
            ...prev,
            selectedIndex:
              (prev.selectedIndex - 1 + filteredTags.length) % filteredTags.length,
          }));
        } else if (e.key === "Tab" || (e.key === "Enter" && !e.metaKey && !e.ctrlKey)) {
          e.preventDefault();
          e.stopPropagation();
          const chosen = filteredTags[tagMenu.selectedIndex];
          if (chosen) applyTagSuggestion(chosen.name);
        } else if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          setTagMenu((prev) => ({ ...prev, active: false }));
        }
      };
      window.addEventListener("keydown", onKeyDown, true);
      return () => window.removeEventListener("keydown", onKeyDown, true);
    }, [editor, tagMenu.active, tagMenu.selectedIndex, filteredTags, applyTagSuggestion]);

    useImperativeHandle(
      ref,
      () => ({
        find(term?: string) { setFind({ term }); },
        annotations() { return editor ? annotations(editor.state.doc) : []; },
        jump(pos) { if (editor) { setFind(null); jumpTo(editor, pos); } },
        task(ordinal, count) {
          if (!editor) return false;
          setFind(null);
          updateReading(editor, { folded: [], term: "" });
          const rows = editor.view.dom.querySelectorAll('li[data-checked="false"]');
          const row = rows[ordinal];
          if (!row || rows.length !== count) return false;
          row.scrollIntoView({ block: "center" });
          if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
            row.animate([{ backgroundColor: "var(--accent-soft)" }, { backgroundColor: "transparent" }], 1800);
          }
          return true;
        },
        position() {
          if (!editor || editor.isDestroyed) return;
          const { from, to } = editor.state.selection;
          return { from, to, scroll: editor.view.dom.closest(".fleeting-editor")?.scrollTop ?? 0 };
        },
        restore(pos) {
          if (!editor || editor.isDestroyed) return;
          editor.commands.setTextSelection({ from: pos.from, to: pos.to });
          const scroller = editor.view.dom.closest(".fleeting-editor");
          if (scroller) scroller.scrollTop = pos.scroll;
        },
        focus(pos) {
          editor?.commands.focus(pos, { scrollIntoView: pos !== undefined });
        },
        getMarkdown() {
          if (!editor) return "";
          return dehydrateMarkdownAssets(editor.getMarkdown());
        },
        hasPendingUpdateWork() {
          return imagePickerOpen.current || pendingImages.current > 0 ||
            Boolean(editor && !editor.isDestroyed && editor.view.composing);
        },
        setMarkdown(md: string) {
          lastEmittedMdRef.current = md;
          editor?.commands.setContent(hydrateMarkdownAssets(md), {
            contentType: "markdown",
            emitUpdate: false,
          });
        },
        scrollToHeading(headingIndex: number) {
          if (!editor) return;
          setFind(null);
          updateReading(editor, { folded: [], term: "" });
          const dom = editor.view.dom;
          const headings = dom.querySelectorAll(":scope > :is(h1, h2, h3, h4)");
          const target = headings[headingIndex];
          if (target) {
            target.scrollIntoView({ behavior: "smooth", block: "center" });
          }
        },
      }),
      [editor]
    );

    const handlePickImage = (e: React.ChangeEvent<HTMLInputElement>) => {
      imagePickerOpen.current = false;
      const file = e.target.files?.[0];
      e.target.value = "";
      if (!file || !editor) return;
      editor.view.focus();
      void insertUploadedImage(editor.view, file, file.name);
    };

    return (
      <div className={`relative flex flex-col h-full min-h-0 ${compact ? "" : "workspace-editor"}`}>
        {find && editor && <FindBar request={find} editor={editor} t={t} onClose={() => setFind(null)} />}
        <div
          data-pen={pen}
          onClickCapture={e => {
            if (!editor || !(e.target instanceof Element)) return;
            const target = e.target;
            const id = target.closest("a")?.getAttribute("href")?.match(/^\.\/note-([a-f0-9-]{36})\.md$/i)?.[1];
            if (id) {
              e.preventDefault();
              if (linkHandler.current) linkHandler.current(id);
              else if (isTauriRuntime()) void api.openMainWindow(id);
            } else if (target instanceof HTMLImageElement && target.parentNode) {
              imagePos.current = editor.view.posAtDOM(target.parentNode,
                Array.from(target.parentNode.childNodes).indexOf(target));
              setLightboxSrc(target.getAttribute("src"));
            }
          }}
          className={`fleeting-editor fleeting-scroll flex-1 min-h-0 overflow-y-auto ${
            compact ? "fleeting-editor--compact px-4 py-3" : "px-8 py-6"
          }`}
          onClick={(e) => {
            if (e.target === e.currentTarget && editable) {
              editor?.commands.focus("end");
            }
          }}
        >
          <div className={compact ? "w-full" : "mx-auto w-full max-w-[660px] pb-16"}>
            <EditorContent editor={editor} />
          </div>
        </div>

        {/* Live #tag autocomplete popover */}
        {tagMenu.active && filteredTags.length > 0 && editable && (
          <div
            data-tag-menu className="absolute left-6 bottom-12 z-30 w-60 max-h-[55vh] overflow-auto rounded-xl border p-1.5 shadow-lg"
            style={{
              background: "var(--bg-elevated)",
              borderColor: "var(--border-strong)",
              boxShadow: "var(--shadow-float)",
            }}
          >
            <div className="px-2 py-1 text-[11px] font-medium" style={{ color: "var(--text-muted)" }}>
              #{tagMenu.query || t("sidebar.tags")}
            </div>
            {filteredTags.map((tag, idx) => (
              <button
                key={tag.name}
                type="button"
                data-current={idx === tagMenu.selectedIndex}
                onMouseDown={e => e.preventDefault()}
                onClick={() => applyTagSuggestion(tag.name)}
                className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-[13px] transition-colors"
                style={{
                  background:
                    idx === tagMenu.selectedIndex ? "var(--accent-soft)" : "transparent",
                  color:
                    idx === tagMenu.selectedIndex ? "var(--accent)" : "var(--text-primary)",
                }}
              >
                <span className="truncate">#{tag.name}</span>
                <span className="text-[11px]" style={{ color: "var(--text-muted)" }}>
                  {tag.count}
                </span>
              </button>
            ))}
          </div>
        )}

        {uploading && <span role="status" className="px-4 py-2 text-xs">{t("editor.pending")}</span>}
        {imageFailed && <button type="button" role="alert" className="px-4 py-2 text-xs text-[var(--danger)]"
          onClick={() => setImageFailed(false)}>{t("editor.imageFailed")} · {t("common.close")}</button>}
        {/* Subtle bottom toolbar */}
        {showToolbar && (
          <div
            data-compact={compact} className="writing-footer flex flex-wrap items-center justify-between gap-2 border-t px-4 py-2 text-[12px]"
            style={{
              borderColor: "var(--border-subtle)",
              background: compact ? "var(--bg-elevated)" : "var(--bg-canvas)",
            }}
          >
            <div className="flex flex-wrap items-center gap-0.5">
              {editor && <WritingTools editor={editor} t={t} language={language} compact={compact}
                editable={editable} pen={pen} setPen={enabled => {
                  setPen(enabled);
                  try { localStorage.setItem("fleeting.pen", String(enabled)); } catch { /* Keep this window usable. */ }
                }} find={() => setFind({})} copy={() => void copySelectedMarkdown(editor)} />}
              {editable && (
                <>
                  {!compact && <>
                  <ToolbarBtn
                    title={t("tips.heading")}
                    shortcut="CmdOrCtrl+2"
                    active={format?.heading}
                    onClick={() => editor?.chain().focus().toggleHeading({ level: 2 }).run()}
                  >
                    <Heading2 size={14} />
                  </ToolbarBtn>
                  <ToolbarBtn
                    title={t("editor.bold")}
                    shortcut="CmdOrCtrl+Shift+B"
                    active={format?.bold}
                    onClick={() => editor?.chain().focus().toggleBold().run()}
                  >
                    <BoldIcon size={14} />
                  </ToolbarBtn>
                  <ToolbarBtn
                    title={t("editor.italic")}
                    shortcut="CmdOrCtrl+I"
                    active={format?.italic}
                    onClick={() => editor?.chain().focus().toggleItalic().run()}
                  >
                    <Italic size={14} />
                  </ToolbarBtn>
                  </>}
                  <ToolbarBtn
                    title={t("editor.taskList")}
                    shortcut="CmdOrCtrl+Shift+T"
                    active={format?.taskList}
                    onClick={() => editor?.chain().focus().toggleTaskList().run()}
                  >
                    <CheckSquare size={14} />
                  </ToolbarBtn>
                  {!compact && <>
                  <ToolbarBtn
                    title={t("editor.quote")}
                    active={format?.blockquote}
                    onClick={() => editor?.chain().focus().toggleBlockquote().run()}
                  >
                    <Quote size={14} />
                  </ToolbarBtn>
                  <ToolbarBtn
                    title={t("editor.codeBlock")}
                    shortcut="Alt+CmdOrCtrl+C"
                    active={format?.codeBlock}
                    onClick={() => editor?.chain().focus().toggleCodeBlock().run()}
                  >
                    <Code2 size={14} />
                  </ToolbarBtn>
                  </>}
                  <ToolbarBtn
                    title={t("editor.insertTag")}
                    onClick={() => editor?.chain().focus().insertContent("#").run()}
                  >
                    <Hash size={14} />
                  </ToolbarBtn>
                  <ToolbarBtn
                    title={t("editor.insertImage")}
                    onClick={() => {
                      const input = fileInputRef.current;
                      if (!input) return;
                      imagePickerOpen.current = true;
                      input.click();
                    }}
                  >
                    <ImagePlus size={14} />
                  </ToolbarBtn>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={handlePickImage}
                  />
                </>
              )}
              <button
                type="button"
                aria-label={t("editor.copyMarkdown")}
                data-shortcut={formatAccelerator(COPY_MARKDOWN_ACCELERATOR)}
                data-hint={hasCopySelection ? undefined : t("tips.copySelection")}
                disabled={!hasCopySelection}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  if (!editor) return;
                  editor.view.focus();
                  void copySelectedMarkdown(editor);
                }}
                className="flex h-7 w-7 items-center justify-center rounded-md text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-40 disabled:hover:bg-transparent"
              >
                <ClipboardCopy size={14} />
              </button>
            </div>
            <div className="flex items-center gap-2">{!uploading && footerRight}</div>
          </div>
        )}

        <div
          role="status"
          className={`pointer-events-none absolute right-4 z-30 ${showToolbar ? "bottom-12" : "bottom-3"}`}
        >
          {copyStatus && (
            <span
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-[12px] text-[var(--text-primary)]"
              style={{ boxShadow: "var(--shadow-float)" }}
            >
              {t(copyStatus)}
            </span>
          )}
        </div>

        {/* Native <dialog> Image Lightbox */}
        <dialog
          ref={lightboxRef}
          {...({ closedby: "any" } as Record<string, string>)}
          aria-label={t("editor.preview")}
          className="overflow-hidden"
        >
          {lightboxSrc && editor && <ImageTools editor={editor} src={lightboxSrc} pos={imagePos.current} t={t}
            close={() => setLightboxSrc(null)} />}
        </dialog>
      </div>
    );
  }
);

function ToolbarBtn({
  title,
  shortcut,
  active,
  onClick,
  children,
}: {
  title: string;
  shortcut?: string;
  active?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={title}
      aria-pressed={active}
      data-shortcut={shortcut && formatAccelerator(shortcut)}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className="flex h-7 w-7 items-center justify-center rounded-md transition-colors"
      style={{
        background: active ? "var(--accent-soft)" : "transparent",
        color: active ? "var(--accent)" : "var(--text-secondary)",
      }}
    >
      {children}
    </button>
  );
}
