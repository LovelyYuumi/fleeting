import { Editor, type JSONContent } from "@tiptap/core";
import Image from "@tiptap/extension-image";
import TaskItem from "@tiptap/extension-task-item";
import TaskList from "@tiptap/extension-task-list";
import { Markdown } from "@tiptap/markdown";
import { NodeSelection, TextSelection } from "@tiptap/pm/state";
import { EditorView } from "@tiptap/pm/view";
import StarterKit from "@tiptap/starter-kit";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  encodeClipboard,
  handleEditorCopy,
  isCopyMarkdownShortcut,
  serializeMarkdownSelection,
  writeMarkdownToClipboard,
} from "./clipboard";

const editors: Editor[] = [];

function createEditor(content: JSONContent[]) {
  const editor = new Editor({
    element: null,
    extensions: [StarterKit, TaskList, TaskItem.configure({ nested: true }), Image, Markdown],
    content: { type: "doc", content },
  });
  editors.push(editor);
  return editor;
}

function text(value: string): JSONContent {
  return { type: "text", text: value };
}

function paragraph(...content: JSONContent[]): JSONContent {
  return { type: "paragraph", content };
}

function item(...content: JSONContent[]): JSONContent {
  return { type: "listItem", content };
}

function textPos(editor: Editor, value: string): number {
  let pos = -1;
  editor.state.doc.descendants((node, at) => {
    if (node.text === value) pos = at;
  });
  if (pos < 0) throw new Error(`Missing fixture text: ${value}`);
  return pos;
}

// The encoder uses ProseMirror's real schema serializer. Only the DOM construction
// sink is in-memory so these tests need neither a webview nor a system clipboard.
class HtmlNode {
  children: HtmlNode[] = [];
  attrs = new Map<string, string>();
  parentNode: HtmlNode | null = null;
  style = { cssText: "", getPropertyValue: () => "" };

  constructor(readonly tag: string, readonly text = "") {}

  get nodeType() { return this.tag === "#text" ? 3 : 1; }
  get nodeName() { return this.tag.toUpperCase(); }
  get tagName() { return this.nodeName; }
  get nodeValue() { return this.text; }
  get childNodes() { return this.children; }
  get firstChild() { return this.children[0] ?? null; }
  get nextSibling() {
    const siblings = this.parentNode?.children ?? [];
    return siblings[siblings.indexOf(this) + 1] ?? null;
  }

  get firstElementChild() {
    return this.children.find((child) => child.tag !== "#text");
  }

  appendChild(child: HtmlNode) {
    if (child.tag === "#fragment") this.children.push(...child.children);
    else this.children.push(child);
    child.parentNode = this;
    return child;
  }

  getAttribute(name: string) { return this.attrs.get(name) ?? null; }
  hasAttribute(name: string) { return this.attrs.has(name); }
  matches(selector: string) {
    const match = /^([\w-]*)(?:\[([\w-]+)(?:="?([^\]" ]+)"?)?\])?$/.exec(selector);
    if (!match) return false;
    const [, tag, attr, value] = match;
    return (!tag || tag === this.tag) && (!attr || (this.hasAttribute(attr) && (!value || this.getAttribute(attr) === value)));
  }

  querySelector(selector: string): HtmlNode | null {
    for (const child of this.children) {
      if (child.matches(selector)) return child;
      const result = child.querySelector(selector);
      if (result) return result;
    }
    return null;
  }

  setAttribute(name: string, value: string) {
    this.attrs.set(name, String(value));
  }

  get innerHTML(): string {
    return this.children.map((child) => child.outerHTML).join("");
  }

  get outerHTML(): string {
    if (this.tag === "#text") return this.text.replaceAll("&", "&amp;").replaceAll("<", "&lt;");
    const pairs = [...this.attrs];
    if (this.style.cssText) pairs.unshift(["style", this.style.cssText]);
    const attrs = pairs.map(([key, value]) => ` ${key}="${value.replaceAll('"', "&quot;")}"`).join("");
    const head = `<${this.tag}${attrs}>`;
    return ["br", "hr", "img", "input"].includes(this.tag) ? head : `${head}${this.innerHTML}</${this.tag}>`;
  }
}

const documentSink = {
  createElement: (tag: string) => new HtmlNode(tag),
  createTextNode: (value: string) => new HtmlNode("#text", value),
  createDocumentFragment: () => new HtmlNode("#fragment"),
  implementation: { createHTMLDocument: () => documentSink },
} as unknown as Document;

function captureClipboardDom(editor: Editor) {
  let clipboardDom: HtmlNode | undefined;
  const ordinary = encodeClipboard(editor.state.selection, {
    ...documentSink,
    createElement(tag: string) {
      const node = new HtmlNode(tag);
      clipboardDom ??= node;
      return node;
    },
  } as unknown as Document);
  return { ...ordinary, dom: clipboardDom! };
}

function pasteInto(target: Editor, html: string, dom: HtmlNode) {
  // Feed the real PM paste parser the DOM produced by the real schema serializer.
  // A browser would obtain this same tree by parsing the clipboard HTML string.
  Object.defineProperty(dom, "innerHTML", { set: (value) => expect(value).toBe(html) });
  vi.stubGlobal("window", {});
  vi.stubGlobal("document", { implementation: { createHTMLDocument: () => ({ body: dom, styleSheets: [] }) } });
  try {
    const view = { state: target.state, someProp: () => undefined, dispatch: target.view.dispatch } as unknown as EditorView;
    expect(EditorView.prototype.pasteHTML.call(view, html, {} as ClipboardEvent)).toBe(true);
  } finally {
    vi.unstubAllGlobals();
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
  for (const editor of editors.splice(0)) editor.destroy();
});

describe("editor clipboard", () => {
  it("uses one line per bullet without synthetic wrapper breaks", () => {
    const editor = createEditor([
      { type: "bulletList", content: [item(paragraph(text("甲"))), item(paragraph(text("乙")))] },
    ]);
    editor.commands.setTextSelection({ from: textPos(editor, "甲"), to: textPos(editor, "乙") + 1 });
    expect(encodeClipboard(editor.state.selection, documentSink).text).toBe("- 甲\n- 乙");
  });

  it("encodes a backwards mixed selection with clipped list text, true numbering, nesting and a hard break", () => {
    const editor = createEditor([
      paragraph(text("before")),
      {
        type: "orderedList",
        attrs: { start: 7 },
        content: [
          item(paragraph(text("excluded item"))),
          item(
            paragraph({ ...text("skip alpha"), marks: [{ type: "bold" }] }, { type: "hardBreak" }, text("continued")),
            {
              type: "taskList",
              content: [
                { type: "taskItem", attrs: { checked: true }, content: [paragraph(text("done & safe"))] },
                { type: "taskItem", attrs: { checked: false }, content: [paragraph(text("todo"))] },
              ],
            },
          ),
          item(paragraph(text("third"))),
        ],
      },
      paragraph(text("end ignore")),
    ]);
    const { doc } = editor.state;
    const selection = TextSelection.create(doc, textPos(editor, "end ignore") + 3, textPos(editor, "skip alpha") + 5);
    editor.view.dispatch(editor.state.tr.setSelection(selection));
    const ordinary = captureClipboardDom(editor);
    expect(ordinary.text).toBe("8. alpha\n   continued\n   - [x] done & safe\n   - [ ] todo\n9. third\n\nend");
    expect(ordinary.html).toMatch(/^<ol\b[^>]*start="8"[^>]*data-pm-slice="3 1 \[\]"/);
    expect(ordinary.html).toContain("<strong>alpha</strong><span><br></span>continued");
    expect(ordinary.html).toContain('data-checked="true"');
    expect(ordinary.html).toContain('data-checked="false"');
    expect(ordinary.html).toContain("☑");
    expect(ordinary.html).toContain("☐");
    expect(ordinary.html).toContain("done &amp; safe");
    expect(ordinary.html).not.toMatch(/excluded item|skip |ignore|before/);
    const markdown = serializeMarkdownSelection(editor.state.selection, editor.markdown!);
    expect(markdown).toMatch(/^8\. \*\*alpha\*\* {2}\n/);
    expect(markdown).toContain("- [x] done &amp; safe");
    expect(markdown).toContain("- [ ] todo");
    expect(markdown).toMatch(/9\. third\n+end$/);
    expect(markdown).not.toMatch(/excluded item|skip |ignore|before/);

    const target = createEditor([paragraph()]);
    pasteInto(target, ordinary.html, ordinary.dom);
    expect(target.state.doc.firstChild?.attrs.start).toBe(8);
    expect(target.state.doc.firstChild?.firstChild?.firstChild?.toJSON()).toEqual({
      type: "paragraph",
      content: [{ ...text("alpha"), marks: [{ type: "bold" }] }, { type: "hardBreak" }, text("continued")],
    });
    const tasks = target.state.doc.firstChild?.firstChild?.lastChild;
    expect(tasks?.firstChild?.attrs.checked).toBe(true);
    expect(tasks?.lastChild?.attrs.checked).toBe(false);
    expect(target.state.doc.lastChild?.textContent).toBe("end");
  });

  it("omits unselected boundary shells without skipping actual blank paragraphs or numbering", () => {
    const editor = createEditor([
      {
        type: "orderedList",
        attrs: { start: 8 },
        content: [item(paragraph(text("left"))), item(paragraph(text("selected")), paragraph(), paragraph(text("again")))],
      },
      paragraph(text("right")),
    ]);
    editor.commands.setTextSelection({ from: textPos(editor, "left") + 4, to: textPos(editor, "right") });
    const ordinary = encodeClipboard(editor.state.selection, documentSink);
    expect(ordinary.text).toBe("9. selected\n\n   again");
    expect(ordinary.html).toBe('<ol start="9" data-pm-slice="1 0 []"><li><p>selected</p><p></p><p>again</p></li></ol>');
  });

  it("keeps within-item character selections exact, including a selected terminal hard break", () => {
    const editor = createEditor([
      { type: "bulletList", content: [item(paragraph(text("ignore keep"), { type: "hardBreak" }, text("ignore")))] },
    ]);
    const start = textPos(editor, "ignore keep");
    editor.commands.setTextSelection({ from: start + 7, to: start + 12 });
    const ordinary = captureClipboardDom(editor);
    expect(ordinary.text).toBe("keep\n");
    expect(ordinary.html).toContain("keep");
    expect(ordinary.html).toContain("<br>");
    expect(ordinary.html).not.toContain("ignore");
    expect(serializeMarkdownSelection(editor.state.selection, editor.markdown!)).toBe("keep  \n");
    const target = createEditor([paragraph()]);
    pasteInto(target, ordinary.html, ordinary.dom);
    expect(target.state.doc.firstChild?.toJSON()).toEqual({
      type: "bulletList",
      content: [item(paragraph(text("keep"), { type: "hardBreak" }))],
    });
  });

  it("preserves selected code indentation and newlines in both encodings", () => {
    const code = "outside\n  alpha\n\nbeta\noutside";
    const editor = createEditor([{ type: "codeBlock", attrs: { language: "ts" }, content: [text(code)] }]);
    const start = textPos(editor, code);
    editor.commands.setTextSelection({ from: start + 8, to: start + 21 });
    const ordinary = encodeClipboard(editor.state.selection, documentSink);
    expect(ordinary.text).toBe("  alpha\n\nbeta");
    expect(ordinary.html).toContain('<code class="language-ts">  alpha\n\nbeta</code>');
    expect(serializeMarkdownSelection(editor.state.selection, editor.markdown!)).toBe("```ts\n  alpha\n\nbeta\n```");
  });

  it("makes selection-only Markdown portable without changing ordinary rich image copy", () => {
    const src = "asset://localhost/%2FUsers%2Fprivate%2Fa1b2c3d4e5f60718.png";
    const editor = createEditor([paragraph(text("not copied")), { type: "image", attrs: { src, alt: "Picture" } }]);
    const pos = editor.state.doc.firstChild!.nodeSize;
    editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, pos)));
    const selection = editor.state.selection;
    expect(encodeClipboard(selection, documentSink)).toMatchObject({ text: "Picture" });
    expect(encodeClipboard(selection, documentSink).html).toContain(`src="${src}"`);
    expect(serializeMarkdownSelection(selection, editor.markdown!)).toBe("![Picture](fleeting-asset://a1b2c3d4e5f60718.png)");
  });

  it("writes both native formats and only deletes after an editable cut", () => {
    const editor = createEditor([paragraph(text("  keep  rest"))]);
    editor.commands.setTextSelection({ from: 1, to: 9 });
    const clipboardData = { clearData: vi.fn(), setData: vi.fn() };
    const preventDefault = vi.fn();
    const dispatch = vi.fn();
    const view = { editable: true, state: editor.state, dom: { ownerDocument: documentSink }, dispatch } as unknown as EditorView;
    const event = { type: "copy", clipboardData, preventDefault } as unknown as ClipboardEvent;
    expect(handleEditorCopy(view, event)).toBe(true);
    expect(clipboardData.setData).toHaveBeenCalledWith("text/plain", "  keep  ");
    expect(clipboardData.setData).toHaveBeenCalledWith("text/html", '<p style="white-space: pre-wrap" data-pm-slice="1 1 []">  keep  </p>');
    expect(preventDefault).toHaveBeenCalledOnce();
    expect(dispatch).not.toHaveBeenCalled();

    const cut = { ...event, type: "cut" } as ClipboardEvent;
    expect(handleEditorCopy({ ...view, editable: false } as EditorView, cut)).toBe(false);
    expect(dispatch).not.toHaveBeenCalled();
    expect(handleEditorCopy(view, cut)).toBe(true);
    expect(dispatch.mock.calls[0][0].doc.textContent).toBe("rest");
    expect(dispatch.mock.calls[0][0].getMeta("uiEvent")).toBe("cut");
    expect(handleEditorCopy(view, { type: "cut" } as ClipboardEvent)).toBe(false);
    expect(dispatch).toHaveBeenCalledOnce();
  });

  it("sends theme-neutral formats to the native writer and cuts only after it succeeds", async () => {
    const editor = createEditor([paragraph(text("selected rest"))]);
    editor.commands.setTextSelection({ from: 1, to: 9 });
    const dispatch = vi.fn();
    const view = { editable: true, state: editor.state, dom: { ownerDocument: documentSink }, dispatch } as unknown as EditorView;
    const event = { type: "cut", preventDefault: vi.fn() } as unknown as ClipboardEvent;
    const write = vi.fn().mockResolvedValue(undefined);
    const onError = vi.fn();
    expect(handleEditorCopy(view, event, { write, onError })).toBe(true);
    expect(write).toHaveBeenCalledWith("selected", '<p data-pm-slice="1 1 []">selected</p>');
    expect(dispatch).not.toHaveBeenCalled();
    await Promise.resolve();
    expect(dispatch.mock.calls[0][0].doc.textContent).toBe(" rest");

    write.mockRejectedValueOnce(new Error("clipboard unavailable"));
    handleEditorCopy(view, event, { write, onError });
    await vi.waitFor(() => expect(onError).toHaveBeenCalledOnce());
    expect(dispatch).toHaveBeenCalledOnce();
  });

  it.each(["MacIntel", "Win32"])("does not replace ordinary copy or code block shortcuts on %s", (platform) => {
    vi.stubGlobal("navigator", { platform });
    const modifier = platform === "MacIntel" ? { metaKey: true } : { ctrlKey: true };
    const matches = (keys: Partial<KeyboardEvent>) => isCopyMarkdownShortcut({ ...modifier, key: "m", ...keys } as KeyboardEvent);
    expect(matches({ shiftKey: true, key: "M" })).toBe(true);
    expect(matches({})).toBe(false);
    expect(matches({ key: "c" })).toBe(false);
    expect(matches({ key: "c", altKey: true })).toBe(false);
    expect(matches({ altKey: true, shiftKey: true })).toBe(false);
    expect(matches({ shiftKey: true, isComposing: true })).toBe(false);
  });

  it("writes explicit Markdown as plain text only", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    await writeMarkdownToClipboard("**选区**");
    expect(writeText).toHaveBeenCalledExactlyOnceWith("**选区**");
  });

  it("falls back to a one-operation text-only copy when the async API is denied", async () => {
    vi.stubGlobal("navigator", { clipboard: { writeText: vi.fn().mockRejectedValue(new Error("denied")) } });
    const clipboardData = { clearData: vi.fn(), setData: vi.fn() };
    const preventDefault = vi.fn();
    const addEventListener = vi.fn();
    const removeEventListener = vi.fn();
    const execCommand = vi.fn(() => {
      addEventListener.mock.calls[0][1]({ clipboardData, preventDefault });
      return true;
    });
    vi.stubGlobal("document", { addEventListener, removeEventListener, execCommand });

    await writeMarkdownToClipboard("- [x] selected");
    expect(execCommand).toHaveBeenCalledExactlyOnceWith("copy");
    expect(clipboardData.setData).toHaveBeenCalledExactlyOnceWith("text/plain", "- [x] selected");
    expect(preventDefault).toHaveBeenCalledOnce();
    expect(removeEventListener).toHaveBeenCalledExactlyOnceWith(...addEventListener.mock.calls[0]);
  });
});
