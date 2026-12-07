import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

const TAG_REGEX = /(?:^|[\s([{\uFF08\u3010,\uFF0C\u3001;\uFF1B])(#[A-Za-z0-9_\u4e00-\u9fff\u3400-\u4dbf\u3040-\u30ff\uac00-\ud7af][A-Za-z0-9_\-\/\u4e00-\u9fff\u3400-\u4dbf\u3040-\u30ff\uac00-\ud7af]*)/g;
const HEX_COLOR_RE = /^#[0-9a-fA-F]{3}([0-9a-fA-F]{3})?([0-9a-fA-F]{2})?$/;
const PURE_NUM_RE = /^#[0-9]+$/;

function buildDecorations(doc: Parameters<typeof DecorationSet.create>[0]): DecorationSet {
  const decorations: Decoration[] = [];

  doc.descendants((node, pos) => {
    if (node.type.name === "codeBlock") {
      return false;
    }
    if (!node.isText || !node.text) return;
    // Skip inline code mark
    if (node.marks.some((m) => m.type.name === "code")) return;

    const text = node.text;
    TAG_REGEX.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = TAG_REGEX.exec(text)) !== null) {
      const full = match[0];
      const tag = match[1].replace(/\/+$/, "");
      if (HEX_COLOR_RE.test(tag) || PURE_NUM_RE.test(tag)) continue;

      const offsetInMatch = full.lastIndexOf(tag);
      const from = pos + match.index + offsetInMatch;
      const to = from + tag.length;
      decorations.push(Decoration.inline(from, to, { class: "fleeting-tag-inline" }));
    }
  });

  return DecorationSet.create(doc, decorations);
}

export const TagHighlightExtension = Extension.create({
  name: "fleetingTagHighlight",

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey("fleetingTagHighlight"),
        state: {
          init(_, { doc }) {
            return buildDecorations(doc);
          },
          apply(tr, oldSet) {
            if (!tr.docChanged) return oldSet;
            return buildDecorations(tr.doc);
          },
        },
        props: {
          decorations(state) {
            return this.getState(state);
          },
        },
      }),
    ];
  },
});
