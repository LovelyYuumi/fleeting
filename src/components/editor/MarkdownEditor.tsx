import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Bold from "@tiptap/extension-bold";
import TaskList from "@tiptap/extension-task-list";
import TaskItem from "@tiptap/extension-task-item";
import Placeholder from "@tiptap/extension-placeholder";
import Image from "@tiptap/extension-image";
import Link from "@tiptap/extension-link";
import { Markdown } from "@tiptap/markdown";
import {
  Bold as BoldIcon,
  CheckSquare,
  Code2,
  Hash,
  Heading2,
  ImagePlus,
  Italic,
  Quote,
  X,
} from "lucide-react";
import { TagHighlightExtension } from "./tagHighlightExtension";
import {
  api,
  dehydrateMarkdownAssets,
  hydrateMarkdownAssets,
  isTauriRuntime,
  resolveAssetUrl,
} from "@/lib/tauri";
import { useModalDialog } from "@/lib/dialogDismiss";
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

export interface MarkdownEditorHandle {
  focus: (pos?: "start" | "end") => void;
  getMarkdown: () => string;
  setMarkdown: (md: string) => void;
  scrollToHeading: (headingIndex: number) => void;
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
  onChange: (markdown: string) => void;
  onSubmitShortcut?: () => void;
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
      onSubmitShortcut,
      footerRight,
    },
    ref
  ) {
    const t = useCallback((k: string) => translate(language, k), [language]);
    const fileInputRef = useRef<HTMLInputElement | null>(null);
    const lightboxRef = useRef<HTMLDialogElement | null>(null);
    const [lightboxSrc, setLightboxSrc] = useState<string | null>(null);

    const lastEmittedMdRef = useRef<string>(contentMd);
    const lastDocKeyRef = useRef<string>(docKey);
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
        .filter((tItem) => tItem.name.toLowerCase().includes(q))
        .slice(0, 8);
    }, [availableTags, tagMenu.active, tagMenu.query]);

    useModalDialog(lightboxRef, Boolean(lightboxSrc), () => setLightboxSrc(null));

    const handleUploadImageFile = useCallback(async (file: File): Promise<string | null> => {
      const arrayBuf = await file.arrayBuffer();
      const bytes = Array.from(new Uint8Array(arrayBuf));
      const mime = file.type || "image/png";
      if (isTauriRuntime()) {
        const info = await api.saveImageAttachment(bytes, mime);
        return resolveAssetUrl(info.assetUri);
      }
      // Browser preview fallback
      return URL.createObjectURL(file);
    }, []);

    const editor = useEditor({
      extensions: [
        StarterKit.configure({
          bold: false,
          heading: { levels: [1, 2, 3, 4] },
          codeBlock: { HTMLAttributes: { spellcheck: "false" } },
        }),
        FleetingBold,
        TaskList,
        TaskItem.configure({ nested: true }),
        Link.configure({
          openOnClick: false,
          autolink: true,
        }),
        Image.configure({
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
        handleKeyDown(view, event) {
          // Cmd/Ctrl + Enter submit (Quick Capture)
          if ((event.metaKey || event.ctrlKey) && event.key === "Enter" && onSubmitRef.current) {
            event.preventDefault();
            onSubmitRef.current();
            return true;
          }

          // Formatting shortcuts from Blueprint 2.5
          const mod = event.metaKey || event.ctrlKey;
          if (mod && event.shiftKey && event.key.toLowerCase() === "t") {
            event.preventDefault();
            editor?.chain().focus().toggleTaskList().run();
            return true;
          }
          if (mod && event.altKey && event.key.toLowerCase() === "c") {
            event.preventDefault();
            editor?.chain().focus().toggleCodeBlock().run();
            return true;
          }
          if (mod && !event.shiftKey && !event.altKey) {
            if (event.key === "1") {
              event.preventDefault();
              editor?.chain().focus().toggleHeading({ level: 1 }).run();
              return true;
            }
            if (event.key === "2") {
              event.preventDefault();
              editor?.chain().focus().toggleHeading({ level: 2 }).run();
              return true;
            }
            if (event.key === "3") {
              event.preventDefault();
              editor?.chain().focus().toggleHeading({ level: 3 }).run();
              return true;
            }
          }

          // Keep view parameter referenced cleanly
          void view;
          return false;
        },
        handlePaste(view, event) {
          const items = event.clipboardData?.items;
          if (!items) return false;
          for (const item of Array.from(items)) {
            if (item.type.startsWith("image/")) {
              const file = item.getAsFile();
              if (!file) continue;
              event.preventDefault();
              void handleUploadImageFile(file).then((src) => {
                if (src) {
                  const node = view.state.schema.nodes.image.create({ src, alt: "image" });
                  const tr = view.state.tr.replaceSelectionWith(node);
                  view.dispatch(tr);
                }
              });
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
            void handleUploadImageFile(file).then((src) => {
              if (src) {
                const node = view.state.schema.nodes.image.create({ src, alt: file.name });
                const tr = view.state.tr.replaceSelectionWith(node);
                view.dispatch(tr);
              }
            });
          }
          return true;
        },
        handleClick(_view, _pos, event) {
          const target = event.target as HTMLElement | null;
          if (target && target.tagName === "IMG") {
            const src = (target as HTMLImageElement).src;
            if (src) {
              setLightboxSrc(src);
              return true;
            }
          }
          return false;
        },
      },
      onUpdate({ editor: ed }) {
        const rawMd = ed.getMarkdown();
        const cleanMd = dehydrateMarkdownAssets(rawMd);
        lastEmittedMdRef.current = cleanMd;
        onChangeRef.current(cleanMd);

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

    // Update editable prop dynamically (e.g. Trash notes are read-only)
    useEffect(() => {
      if (editor && editor.isEditable !== editable) {
        editor.setEditable(editable);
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
          .insertContentAt({ from: tagMenu.from, to: tagMenu.to }, `#${tagName} `)
          .run();
        setTagMenu((prev) => ({ ...prev, active: false }));
      },
      [editor, tagMenu.from, tagMenu.to]
    );

    // Handle keyboard navigation when tag autocomplete popup is open
    useEffect(() => {
      if (!tagMenu.active || filteredTags.length === 0) return;
      const onKeyDown = (e: KeyboardEvent) => {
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
          setTagMenu((prev) => ({ ...prev, active: false }));
        }
      };
      window.addEventListener("keydown", onKeyDown, true);
      return () => window.removeEventListener("keydown", onKeyDown, true);
    }, [tagMenu.active, tagMenu.selectedIndex, filteredTags, applyTagSuggestion]);

    useImperativeHandle(
      ref,
      () => ({
        focus(pos = "end") {
          editor?.commands.focus(pos);
        },
        getMarkdown() {
          if (!editor) return "";
          return dehydrateMarkdownAssets(editor.getMarkdown());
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
          const dom = editor.view.dom;
          const headings = dom.querySelectorAll("h1, h2, h3, h4");
          const target = headings[headingIndex];
          if (target) {
            target.scrollIntoView({ behavior: "smooth", block: "center" });
          }
        },
      }),
      [editor]
    );

    const handlePickImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = "";
      if (!file || !editor) return;
      const src = await handleUploadImageFile(file);
      if (src) {
        editor.chain().focus().setImage({ src, alt: file.name }).run();
      }
    };

    return (
      <div className="relative flex flex-col h-full min-h-0">
        <div
          className={`fleeting-editor fleeting-scroll flex-1 min-h-0 overflow-y-auto ${
            compact ? "fleeting-editor--compact px-4 py-3" : "px-8 py-6"
          }`}
          onClick={(e) => {
            if (e.target === e.currentTarget && editable) {
              editor?.commands.focus("end");
            }
          }}
        >
          <div className={compact ? "w-full" : "mx-auto w-full max-w-[720px] pb-16"}>
            <EditorContent editor={editor} />
          </div>
        </div>

        {/* Live #tag autocomplete popover */}
        {tagMenu.active && filteredTags.length > 0 && editable && (
          <div
            className="absolute left-6 bottom-12 z-30 w-60 rounded-xl border p-1.5 shadow-lg"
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
                onMouseDown={(e) => {
                  e.preventDefault();
                  applyTagSuggestion(tag.name);
                }}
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

        {/* Subtle bottom toolbar */}
        {showToolbar && (
          <div
            className="flex items-center justify-between gap-2 border-t px-4 py-2 text-[12px]"
            style={{
              borderColor: "var(--border-subtle)",
              background: compact ? "var(--bg-elevated)" : "var(--bg-canvas)",
            }}
          >
            <div className="flex items-center gap-0.5">
              {editable && (
                <>
                  <ToolbarBtn
                    title={t("editor.heading")}
                    active={editor?.isActive("heading")}
                    onClick={() => editor?.chain().focus().toggleHeading({ level: 2 }).run()}
                  >
                    <Heading2 size={14} />
                  </ToolbarBtn>
                  <ToolbarBtn
                    title={t("editor.bold")}
                    active={editor?.isActive("bold")}
                    onClick={() => editor?.chain().focus().toggleBold().run()}
                  >
                    <BoldIcon size={14} />
                  </ToolbarBtn>
                  <ToolbarBtn
                    title={t("editor.italic")}
                    active={editor?.isActive("italic")}
                    onClick={() => editor?.chain().focus().toggleItalic().run()}
                  >
                    <Italic size={14} />
                  </ToolbarBtn>
                  <ToolbarBtn
                    title={t("editor.taskList")}
                    active={editor?.isActive("taskList")}
                    onClick={() => editor?.chain().focus().toggleTaskList().run()}
                  >
                    <CheckSquare size={14} />
                  </ToolbarBtn>
                  <ToolbarBtn
                    title={t("editor.quote")}
                    active={editor?.isActive("blockquote")}
                    onClick={() => editor?.chain().focus().toggleBlockquote().run()}
                  >
                    <Quote size={14} />
                  </ToolbarBtn>
                  <ToolbarBtn
                    title={t("editor.codeBlock")}
                    active={editor?.isActive("codeBlock")}
                    onClick={() => editor?.chain().focus().toggleCodeBlock().run()}
                  >
                    <Code2 size={14} />
                  </ToolbarBtn>
                  <ToolbarBtn
                    title={t("editor.insertTag")}
                    onClick={() => editor?.chain().focus().insertContent("#").run()}
                  >
                    <Hash size={14} />
                  </ToolbarBtn>
                  <ToolbarBtn
                    title={t("editor.insertImage")}
                    onClick={() => fileInputRef.current?.click()}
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
            </div>
            <div className="flex items-center gap-2">{footerRight}</div>
          </div>
        )}

        {/* Native <dialog> Image Lightbox */}
        <dialog
          ref={lightboxRef}
          {...({ closedby: "any" } as Record<string, string>)}
          aria-label="Image Preview"
          className="overflow-hidden"
        >
          {lightboxSrc && (
            <div className="relative flex max-h-[85vh] max-w-[85vw] items-center justify-center p-3">
              <img
                src={lightboxSrc}
                alt="Preview"
                className="max-h-[80vh] max-w-[80vw] rounded-lg object-contain"
              />
              <button
                type="button"
                aria-label={t("common.close")}
                onClick={() => lightboxRef.current?.close()}
                className="absolute right-4 top-4 flex h-8 w-8 items-center justify-center rounded-full border transition-colors"
                style={{
                  background: "var(--bg-elevated)",
                  borderColor: "var(--border-strong)",
                  color: "var(--text-primary)",
                }}
              >
                <X size={15} />
              </button>
            </div>
          )}
        </dialog>
      </div>
    );
  }
);

function ToolbarBtn({
  title,
  active,
  onClick,
  children,
}: {
  title: string;
  active?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      onMouseDown={(e) => {
        e.preventDefault();
        onClick();
      }}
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
