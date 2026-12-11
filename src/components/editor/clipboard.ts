import type { MarkdownManager } from "@tiptap/markdown";
import {
  DOMSerializer,
  Fragment,
  Slice,
  type Node as ProseMirrorNode,
  type ResolvedPos,
} from "@tiptap/pm/model";
import { TextSelection, type Selection } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { isMac } from "@/lib/platform";
import { dehydrateMarkdownAssets } from "@/lib/tauri";

const COPY_MARKDOWN_KEY = "m";
export const COPY_MARKDOWN_ACCELERATOR = `CmdOrCtrl+Shift+${COPY_MARKDOWN_KEY.toUpperCase()}`;

export function isCopyMarkdownShortcut(event: KeyboardEvent): boolean {
  if (event.isComposing || event.altKey || !event.shiftKey || event.key.toLowerCase() !== COPY_MARKDOWN_KEY) {
    return false;
  }
  return isMac() ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
}

function isPartialTextblock(selection: Selection): boolean {
  const { $from, $to } = selection;
  return selection instanceof TextSelection && $from.sameParent($to) && $from.parent.isTextblock &&
    ($from.parentOffset > 0 || $to.parentOffset < $to.parent.content.size);
}

function setListStart(list: ProseMirrorNode, start: number | undefined): ProseMirrorNode {
  return start === undefined || start === list.attrs.start
    ? list
    : list.type.create({ ...list.attrs, start }, list.content, list.marks);
}

function listStart(node: ProseMirrorNode): number | undefined {
  if (node.type.name !== "orderedList") return undefined;
  return Number.isInteger(node.attrs.start) ? node.attrs.start : 1;
}

function rebaseOrderedLists(fragment: Fragment, $from: ResolvedPos, openStart: number, depth = 1): Fragment {
  const first = fragment.firstChild;
  if (!first || depth > openStart) return fragment;
  const start = listStart(first);
  const node = first.copy(rebaseOrderedLists(first.content, $from, openStart, depth + 1));
  return fragment.replaceChild(0, setListStart(node, start === undefined ? start : start + $from.index(depth)));
}

// A range ending at the start of a textblock (or starting at its end) may
// include an empty open shell, not an actual blank paragraph or list item.
function omitEmptyEdge(fragment: Fragment, open: number, left: boolean): { content: Fragment; open: number } {
  const index = left ? 0 : fragment.childCount - 1;
  const edge = fragment.maybeChild(index);
  if (!edge || open < 1) return { content: fragment, open };
  if (open > 1) {
    const child = omitEmptyEdge(edge.content, open - 1, left);
    if (child.content.size > 0) {
      const start = listStart(edge);
      const skipped = left && child.content.childCount < edge.childCount ? 1 : 0;
      const node = setListStart(edge.copy(child.content), start === undefined ? start : start + skipped);
      return { content: fragment.replaceChild(index, node), open: child.open + 1 };
    }
  }
  const nodes: ProseMirrorNode[] = [];
  fragment.forEach((node, _offset, childIndex) => {
    if (childIndex !== index) nodes.push(node);
  });
  return { content: Fragment.fromArray(nodes), open: 0 };
}

function getClipboardSlice(selection: Selection): Slice {
  let { content, openStart, openEnd } = selection.content();
  const { $from, $to } = selection;
  content = rebaseOrderedLists(content, $from, openStart);
  if ($from.parent.isTextblock && $from.parentOffset > 0 && $from.parentOffset === $from.parent.content.size) {
    ({ content, open: openStart } = omitEmptyEdge(content, openStart, true));
  }
  if ($to.parent.isTextblock && $to.parentOffset === 0 && $to.parent.content.size > 0) {
    ({ content, open: openEnd } = omitEmptyEdge(content, openEnd, false));
  }
  return content.size ? new Slice(content, openStart, openEnd) : Slice.empty;
}

function presentationContent(selection: Selection, content: Fragment): Fragment {
  if (isPartialTextblock(selection)) {
    for (let depth = 1; depth < selection.$from.depth; depth++) content = content.firstChild!.content;
  }
  return content;
}

function orderedMarker(number: number, type: string | null): string {
  if (number < 1) return String(number);
  if (type === "a" || type === "A") {
    let marker = "";
    for (let n = number; n > 0; n = Math.floor((n - 1) / 26)) {
      marker = String.fromCharCode((type === "a" ? 97 : 65) + (n - 1) % 26) + marker;
    }
    return marker;
  }
  if ((type === "i" || type === "I") && number <= 3999) {
    const digits = ["", "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX"];
    const tens = ["", "X", "XX", "XXX", "XL", "L", "LX", "LXX", "LXXX", "XC"];
    const hundreds = ["", "C", "CC", "CCC", "CD", "D", "DC", "DCC", "DCCC", "CM"];
    const roman = "M".repeat(Math.floor(number / 1000)) +
      hundreds[Math.floor(number / 100) % 10] + tens[Math.floor(number / 10) % 10] + digits[number % 10];
    return type === "i" ? roman.toLowerCase() : roman;
  }
  return String(number);
}

function serializePlainText(content: Fragment, separator = "\n\n"): string {
  const parts: string[] = [];
  content.forEach((node) => {
    switch (node.type.name) {
      case "orderedList":
      case "bulletList":
      case "taskList": {
        const start = listStart(node);
        const items: string[] = [];
        node.forEach((item, _offset, index) => {
          const prefix = start !== undefined ? `${orderedMarker(start + index, node.attrs.type)}. `
            : item.type.name === "taskItem" ? (item.attrs.checked ? "- [x] " : "- [ ] ") : "- ";
          const lines = serializePlainText(item.content, "\n").split("\n");
          // When the selection begins in a sublist, its ancestor is only an
          // indentation carrier. Its own text and marker were not selected.
          const showMarker = item.firstChild?.type.name === "paragraph" || item.childCount === 0;
          items.push(lines.map((line, i) => {
            if (i === 0 && showMarker) return line ? prefix + line : prefix.trimEnd();
            return line ? " ".repeat(prefix.length) + line : "";
          }).join("\n"));
        });
        parts.push(items.join("\n"));
        break;
      }
      case "hardBreak":
        parts.push("\n");
        break;
      case "image":
        parts.push(node.attrs.alt || "");
        break;
      case "horizontalRule":
        parts.push("---");
        break;
      default:
        parts.push(node.isText ? node.text! : serializePlainText(node.content, node.inlineContent ? "" : separator));
    }
  });
  return parts.join(separator);
}

function serializeClipboardHtml(selection: Selection, slice: Slice, document: Document): string {
  let { content, openStart, openEnd } = slice;
  const context: unknown[] = [];
  // Match PM's inline-copy representation, but leave list containers in the
  // actual HTML for structural selections, not just in private metadata.
  if (isPartialTextblock(selection)) {
    while (openStart > 1 && openEnd > 1 && content.childCount === 1) {
      const node = content.firstChild!;
      context.push(node.type.name, node.attrs);
      content = node.content;
      openStart--;
      openEnd--;
    }
  }
  const schema = selection.$from.doc.type.schema;
  const base = DOMSerializer.fromSchema(schema);
  const serializer = new DOMSerializer({
    ...base.nodes,
    paragraph: (node) => /^\s|\s$| {2}|\t/.test(node.textContent)
      ? ["p", { style: "white-space: pre-wrap" }, 0]
      : base.nodes.paragraph(node),
    listItem: (node) => node.firstChild?.type.name === "paragraph"
      ? base.nodes.listItem(node)
      : ["li", { style: "list-style-type: none" }, 0],
    // A glyph stays visible in rich-text apps that strip form controls. PM's
    // task parser takes the checked attr and reads only the content div.
    taskItem: (node) => [
      "li",
      { "data-type": "taskItem", "data-checked": node.attrs.checked, style: "list-style-type: none" },
      ...(node.firstChild?.type.name === "paragraph"
        ? [["span", { style: "float: left; margin-right: .35em" }, node.attrs.checked ? "☑" : "☐"]]
        : []),
      ["div", 0],
    ],
    // PM ignores a terminal BR in a block on paste (often a browser filler).
    // An inline parent distinguishes a real selected hard break.
    hardBreak: () => ["span", ["br"]],
  }, base.marks);
  const wrapper = document.createElement("div");
  serializer.serializeFragment(content, { document }, wrapper);
  wrapper.firstElementChild?.setAttribute("data-pm-slice", `${openStart} ${openEnd} ${JSON.stringify(context)}`);
  return wrapper.innerHTML;
}

export function encodeClipboard(selection: Selection, document: Document): { text: string; html: string } {
  if (selection.empty) return { text: "", html: "" };
  const slice = getClipboardSlice(selection);
  return {
    text: serializePlainText(presentationContent(selection, slice.content)),
    html: serializeClipboardHtml(selection, slice, document),
  };
}

interface NativeClipboardWriter {
  write: (text: string, html: string) => Promise<void>;
  onError: () => void;
}

export function handleEditorCopy(view: EditorView, event: ClipboardEvent, native?: NativeClipboardWriter): boolean {
  const cut = event.type === "cut";
  const { doc, selection } = view.state;
  const { clipboardData } = event;
  if (selection.empty || (cut && !view.editable) || (!native && !clipboardData)) return false;

  const document = view.dom.ownerDocument.implementation.createHTMLDocument();
  const { text, html } = encodeClipboard(selection, document);
  const removeSelection = () => {
    if (!view.isDestroyed && cut && view.editable && view.state.doc === doc && view.state.selection.eq(selection)) {
      view.dispatch(view.state.tr.deleteSelection().scrollIntoView().setMeta("uiEvent", "cut"));
    }
  };
  event.preventDefault();
  if (native) {
    void native.write(text, html).then(removeSelection, native.onError);
  } else if (clipboardData) {
    clipboardData.clearData();
    clipboardData.setData("text/html", html);
    clipboardData.setData("text/plain", text);
    removeSelection();
  }
  return true;
}

export function serializeMarkdownSelection(selection: Selection, markdown: MarkdownManager): string {
  if (selection.empty) return "";
  const content = presentationContent(selection, getClipboardSlice(selection).content);
  return dehydrateMarkdownAssets(markdown.serialize({ type: "doc", content: content.toJSON() ?? [] }));
}

export async function writeMarkdownToClipboard(markdown: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(markdown);
      return;
    } catch {
      // Some webviews expose the async API but reject writes from their app origin.
    }
  }

  let written = false;
  const onCopy = (event: ClipboardEvent) => {
    if (!event.clipboardData) return;
    event.clipboardData.clearData();
    event.clipboardData.setData("text/plain", markdown);
    event.preventDefault();
    written = true;
  };
  document.addEventListener("copy", onCopy, true);
  try {
    if (!document.execCommand("copy") || !written) throw new Error("Clipboard write failed");
  } finally {
    document.removeEventListener("copy", onCopy, true);
  }
}
