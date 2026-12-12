import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { Markdown } from "@tiptap/markdown";
import { describe, expect, it } from "vitest";
import { annotations, findRanges, markBlock, Reading } from "./reading";
import { MarkdownImage, fillTemplate, pastedTable, richFormats, slashQuery, webLink } from "./formatting";

function openDoc(text: string) {
  return new Editor({ element: null, extensions: [StarterKit.configure({ codeBlock: false }), ...richFormats, Reading, MarkdownImage, Markdown],
    contentType: "markdown", content: text });
}

describe("portable writing tools", () => {
  it("locates a phrase across emphasis without changing the text", () => {
    const ed = openDoc("🎵 海**边**a.B 海边A.B");
    const ranges = findRanges(ed.state.doc, "海边a.b");
    expect(ranges).toHaveLength(2);
    expect(ranges.map(r => ed.state.doc.textBetween(r.from, r.to))).toEqual(["海边a.B", "海边A.B"]);
    expect(findRanges(ed.state.doc, "[")).toHaveLength(0);
  });
  it("keeps normal quotes, code, note links and callouts distinct on round trip", () => {
    const md = "> **决定**\n>\n> 看[议程](./note-abcdef.md)和 **附件**\n\n> 普通引用\n\n~~~js\nconst a = 1\n~~~";
    const ed = openDoc(md);
    const next = openDoc(ed.getMarkdown());
    expect(annotations(next.state.doc)).toMatchObject([{ title: "决定", text: "看议程和 附件" }]);
    expect(next.getMarkdown()).toContain("(./note-abcdef.md)");
    expect(next.state.doc.lastChild?.attrs.language).toBe("js");
  });
  it("converts a paragraph and changes its type without nesting", () => {
    const ed = openDoc("keep **this**");
    const fake = { get state() { return ed.state; }, view: { dispatch: (tr: typeof ed.state.tr) => ed.view.dispatch(tr), focus: () => {} } } as Editor;
    markBlock(fake, "决定");
    markBlock(fake, "提醒");
    expect(annotations(ed.state.doc)).toMatchObject([{ title: "提醒", text: "keep this" }]);
    expect(ed.getMarkdown()).toContain("**this**");
  });
  it("keeps nested fence examples inside a single code block after editing", () => {
    const inner = "```\n- [ ] sample\n```";
    const ed = openDoc("````md\n" + inner + "\n````");
    expect(openDoc(ed.getMarkdown()).getJSON()).toEqual(ed.getJSON());
    expect(ed.state.doc.firstChild?.textContent).toBe(inner);
  });

  it.each(["photo[1].png", "截图]1", "trailing\\", "abc[def](x)"])("roundtrips image alt %s", alt => {
    const src = "fleeting-asset://a1b2c3d4e5f60718.png";
    const editor = openDoc("seed");
    const md = editor.markdown!.serialize({ type: "doc", content: [{ type: "image", attrs: { alt, src } }] });
    const reopened = openDoc(md);
    expect(reopened.state.doc.firstChild?.attrs).toMatchObject({ src, alt });
    expect(reopened.getMarkdown()).toBe(md);
  });

  it("encodes URL delimiters without changing selected text", () => {
    const href = webLink("https://a.test/b)c");
    expect(href).toBe("https://a.test/b%29c");
    expect(webLink("https://")).toBeNull();
    const ed = openDoc("[label](" + href + ")");
    expect(openDoc(ed.getMarkdown()).state.doc.textContent).toBe("label");
  });

  it("preserves Markdown tables and links", () => {
    const ed = openDoc("| Name | Link |\n| --- | --- |\n| A | [B](https://example.com) |");
    expect(openDoc(ed.getMarkdown()).getJSON()).toEqual(ed.getJSON());
    expect(pastedTable("A\tB\n1\t2")?.content.length).toBe(2);
    expect(pastedTable("A\tB\n1")).toBeUndefined();
  });
  it("limits slash commands and fills templates with local time", () => {
    expect(slashQuery("/决定")).toBe("决定");
    expect(slashQuery("/usr/bin")).toBeUndefined();
    expect(slashQuery("https://")).toBeUndefined();
    expect(fillTemplate("{{date}} {{time}}", new Date(2026, 0, 2, 3, 4))).toBe("2026-01-02 03:04");
  });
});
