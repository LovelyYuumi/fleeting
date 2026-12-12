import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

const TAG_REGEX =
  /(?:^|[\s\u00A0\u200B\uFEFF([{\uFF08\u3010,\uFF0C\u3001;\uFF1B])(#[A-Za-z0-9_\u4e00-\u9fff\u3400-\u4dbf\u3040-\u30ff\uac00-\ud7af][A-Za-z0-9_\-\/\u4e00-\u9fff\u3400-\u4dbf\u3040-\u30ff\uac00-\ud7af]*)/g;
const HEX_COLOR_RE = /^#[0-9a-fA-F]{3}([0-9a-fA-F]{3})?([0-9a-fA-F]{2})?$/;
const PURE_NUM_RE = /^#[0-9]+$/;

const TAG_HIGHLIGHT_KEY = new PluginKey<DecorationSet>("fleetingTagHighlight");
const FORCE_REFRESH_META = "fleetingTagHighlightForceRefresh";

export interface TagRange {
  tag: string;
  from: number;
  to: number;
}

export function findTagRanges(text: string, basePos = 0): TagRange[] {
  const ranges: TagRange[] = [];
  TAG_REGEX.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = TAG_REGEX.exec(text)) !== null) {
    const full = match[0];
    const tag = match[1].replace(/\/+$/, "");
    if (!tag || tag === "#" || HEX_COLOR_RE.test(tag) || PURE_NUM_RE.test(tag)) {
      continue;
    }
    const offsetInMatch = full.lastIndexOf(tag);
    const from = basePos + match.index + offsetInMatch;
    const to = from + tag.length;
    ranges.push({ tag, from, to });
  }
  return ranges;
}

function decorationsIn(doc: Parameters<typeof DecorationSet.create>[0], from = 0, to = doc.content.size) {
  const decorations: Decoration[] = [];

  doc.nodesBetween(from, to, (node, pos) => {
    if (node.type.name === "codeBlock") {
      return false;
    }
    if (!node.isText || !node.text) return;
    // Skip inline code mark
    if (node.marks.some((m) => m.type.name === "code")) return;

    for (const range of findTagRanges(node.text, pos)) {
      decorations.push(
        Decoration.inline(range.from, range.to, { class: "fleeting-tag-inline" })
      );
    }
  });

  return decorations;
}

export const TagHighlightExtension = Extension.create({
  name: "fleetingTagHighlight",

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: TAG_HIGHLIGHT_KEY,
        state: {
          init(_, { doc }) {
            return DecorationSet.create(doc, decorationsIn(doc));
          },
          apply(tr, oldSet) {
            if (!tr.docChanged && !tr.getMeta(FORCE_REFRESH_META)) return oldSet;
            const { doc, before } = tr;
            const start = before.content.findDiffStart(doc.content);
            const end = before.content.findDiffEnd(doc.content);
            if (start !== null && end && !tr.getMeta(FORCE_REFRESH_META)) {
              const from = doc.resolve(start);
              const to = doc.resolve(end.b);
              if (from.sameParent(to) && from.parent.isTextblock) {
                const mapped = oldSet.map(tr.mapping, doc);
                const left = from.start(), right = from.end();
                const kept = mapped.remove(mapped.find(left, right));
                return kept.add(doc, decorationsIn(doc, left, right));
              }
            }
            return DecorationSet.create(doc, decorationsIn(doc));
          },
        },
        props: {
          decorations(state) {
            return TAG_HIGHLIGHT_KEY.getState(state);
          },
          handleDOMEvents: {
            // In macOS WKWebView, ProseMirror suppresses DOM decoration wrapping during
            // Chinese/CJK IME composition; dispatch a lightweight refresh right after
            // compositionend so newly committed #tags immediately receive pill styling.
            compositionend(view) {
              const refresh = () => {
                if (!view.isDestroyed && !view.composing) {
                  view.dispatch(view.state.tr.setMeta(FORCE_REFRESH_META, true));
                }
              };
              requestAnimationFrame(refresh);
              window.setTimeout(refresh, 45);
              return false;
            },
          },
        },
      }),
    ];
  },
});
