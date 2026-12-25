import { Extension, type Editor } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { NoteLinkStatus } from "@/types";

export const blockNames = {
  key: ["重点", "Key point"], decision: ["决定", "Decision"],
  warning: ["提醒", "Reminder"], question: ["问题", "Question"],
};
export type Kind = keyof typeof blockNames;
export const kinds = Object.keys(blockNames) as Kind[];

export function blockKind(node: PMNode) {
  const title = node.firstChild;
  if (node.type.name !== "blockquote" || node.childCount < 2 ||
      title?.type.name !== "paragraph" || title.childCount !== 1 ||
      !title.firstChild?.marks.some(mark => mark.type.name === "bold")) return;
  return kinds.find(kind => blockNames[kind].includes(title.textContent));
}

export function annotations(doc: PMNode) {
  const result: { pos: number; kind: Kind; title: string; text: string }[] = [];
  doc.forEach((node, pos) => {
    const kind = blockKind(node);
    if (kind) result.push({ pos, kind, title: node.firstChild!.textContent,
      text: node.textBetween(node.firstChild!.nodeSize, node.content.size, "\n") });
  });
  return result;
}

export function removeBlock(editor: Editor) {
  const { selection: { $from }, tr } = editor.state;
  if (!$from.depth) return;
  const block = $from.node(1);
  if (!blockKind(block)) return;
  const start = $from.before(1);
  tr.replaceWith(start, start + block.nodeSize, block.content.cut(block.firstChild!.nodeSize));
  tr.setSelection(TextSelection.near(tr.doc.resolve(start)));
  editor.view.dispatch(tr.scrollIntoView());
  editor.view.focus();
}

export function markBlock(editor: Editor, title: string) {
  const { doc, schema, selection, tr } = editor.state;
  const { $from, $to } = selection;
  const start = $from.depth ? $from.before(1) : $from.pos;
  const end = $to.depth ? $to.after(1) : $to.pos;
  const nodes = doc.slice(start, end).content;
  const first = nodes.firstChild;
  if (!first) return;
  const header = schema.nodes.paragraph.create(null, schema.text(title, [schema.marks.bold.create()]));
  const content = nodes.childCount === 1 && blockKind(first)
    ? first.content.cut(first.firstChild!.nodeSize) : nodes;
  const quote = schema.nodes.blockquote.createChecked(null, content.addToStart(header));
  tr.replaceWith(start, end, quote);
  tr.setSelection(TextSelection.near(tr.doc.resolve(start + 1 + header.nodeSize)));
  editor.view.dispatch(tr.scrollIntoView());
  editor.view.focus();
}

// Join adjacent text with different marks. Split at inline atoms so offsets
// stay in ProseMirror coordinates, even around images and emoji.
export function findRanges(doc: PMNode, term: string) {
  const result: { from: number; to: number }[] = [];
  if (!term) return result;
  const re = new RegExp(term.replace(/[.*+?^$()|{}[\]\\]/g, "\\$&"), "giu");
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return;
    let run = "", start = pos + 1;
    function emit() {
      for (const match of run.matchAll(re)) {
        const from = start + match.index!;
        result.push({ from, to: from + match[0].length });
      }
      run = "";
    }
    node.forEach((child, offset) => {
      if (child.isText) run += child.text;
      else { emit(); start = pos + 1 + offset + child.nodeSize; }
    });
    emit();
    return false;
  });
  return result;
}

export function headingIndicesFromPositions(doc: PMNode, positions: number[]): number[] {
  if (!positions.length) return [];
  const set = new Set(positions);
  const out: number[] = [];
  let idx = 0;
  doc.forEach((node, pos) => {
    if (node.type.name === "heading") {
      if (set.has(pos)) out.push(idx);
      idx++;
    }
  });
  return out;
}

export function headingPositionsFromIndices(doc: PMNode, indices: number[]): number[] {
  if (!indices.length) return [];
  const set = new Set(indices);
  const out: number[] = [];
  let idx = 0;
  doc.forEach((node, pos) => {
    if (node.type.name === "heading") {
      if (set.has(idx)) out.push(pos);
      idx++;
    }
  });
  return out;
}

interface ReadingOptions {
  folded: number[];
  term: string;
  index: number;
  foldLabel: string;
  summary: string;
  linkStatuses: Record<string, NoteLinkStatus>;
  brokenLabel: string;
  trashedLabel: string;
}
interface ReadingState extends ReadingOptions { marks: DecorationSet; count: number }
export const reading = new PluginKey<ReadingState>("fleeting-read");

function decorate(doc: PMNode, options: ReadingOptions): ReadingState {
  const marks: Decoration[] = [];
  const hits = findRanges(doc, options.term);
  const index = hits.length ? (options.index % hits.length + hits.length) % hits.length : 0;
  hits.forEach(({ from, to }, i) => marks.push(Decoration.inline(from, to,
    { class: i === index ? "hit current-hit" : "hit" })));
  if (Object.keys(options.linkStatuses).length > 0) {
    doc.descendants((node, pos) => {
      if (!node.isText) return;
      const linkMark = node.marks.find((m) => m.type.name === "link");
      const href = typeof linkMark?.attrs?.href === "string" ? linkMark.attrs.href : "";
      const id = href.match(/^\.\/note-([a-f0-9-]{36})\.md$/i)?.[1];
      if (!id) return;
      const status = options.linkStatuses[id];
      if (status === "trashed" || status === "missing") {
        marks.push(
          Decoration.inline(pos, pos + node.nodeSize, {
            class: status === "trashed" ? "note-link-trashed" : "note-link-missing",
            "data-tooltip": status === "trashed" ? options.trashedLabel : options.brokenLabel,
          }),
        );
      }
    });
  }
  let hiddenBelow = Infinity;
  let summary: { blocks: number; tasks: number } | undefined;
  doc.forEach((node, pos) => {
    const end = pos + node.nodeSize;
    const heading = node.type.name === "heading";
    if (heading && node.attrs.level <= hiddenBelow) hiddenBelow = Infinity;
    if (hiddenBelow !== Infinity) {
      if (summary) {
        summary.blocks++;
        node.descendants(child => {
          if (child.type.name === "taskItem" && !child.attrs.checked) summary!.tasks++;
        });
      }
      marks.push(Decoration.node(pos, end, { class: "folded-content" }, { folded: true }));
      return;
    }
    const kind = blockKind(node);
    if (kind) marks.push(Decoration.node(pos, end, { class: "note-block tone-" + kind }));
    if (!heading || options.term) return;
    const folded = options.folded.includes(pos);
    if (folded) {
      hiddenBelow = node.attrs.level;
      const counts = { blocks: 0, tasks: 0 };
      summary = counts;
      marks.push(Decoration.widget(end - 1, () => {
        const badge = document.createElement("span");
        badge.className = "fold-summary";
        badge.textContent = options.summary.replace("{n}", String(counts.blocks)).replace("{t}", String(counts.tasks));
        badge.setAttribute("aria-hidden", "true");
        return badge;
      }, { side: 1 }));
    }
    marks.push(Decoration.widget(pos + 1, (view, getPosition) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "fold-toggle";
      button.textContent = folded ? "▸" : "▾";
      button.setAttribute("aria-expanded", String(!folded));
      button.setAttribute("aria-label", options.foldLabel);
      button.dataset.tooltip = options.foldLabel;
      button.onmousedown = e => e.preventDefault();
      button.onclick = () => {
        const widget = getPosition();
        if (widget === undefined) return;
        const pos = widget - 1;
        const current = reading.getState(view.state)!.folded;
        const next = folded ? current.filter(n => n !== pos) : [...current, pos];
        const tr = view.state.tr.setMeta(reading, { folded: next });
        tr.setSelection(TextSelection.create(tr.doc, pos + 1));
        view.dispatch(tr);
        view.focus();
      };
      return button;
    }, { side: -1, stopEvent: () => true, key: [folded, options.foldLabel].join("-") }));
  });
  return { ...options, marks: DecorationSet.create(doc, marks), index, count: hits.length };
}

export const Reading = Extension.create({
  name: "fleetingReading",
  addProseMirrorPlugins: () => [new Plugin<ReadingState>({
    key: reading,
    state: {
      init: (_, state) =>
        decorate(state.doc, {
          term: "",
          index: 0,
          folded: [],
          foldLabel: "Fold",
          summary: "{n} · {t}",
          linkStatuses: {},
          brokenLabel: "Missing note",
          trashedLabel: "In trash",
        }),
      apply(tr, previous) {
        const changes = tr.getMeta(reading);
        if (!changes && !tr.docChanged && !(previous.folded.length && tr.selectionSet)) return previous;
        // Plain paragraph edits only move later decorations. Avoid walking
        // a long note on each keystroke when nothing structural changed.
        if (tr.docChanged && !changes && !previous.term && !previous.folded.length &&
            Object.keys(previous.linkStatuses).length === 0 &&
            tr.steps.length === 1 && tr.mapping.maps.length === 1) {
          let inline = false;
          tr.mapping.maps[0].forEach((from, to, start, end) => {
            const a = tr.before.resolve(from), b = tr.doc.resolve(start);
            inline = a.depth === 1 && b.depth === 1 &&
              a.parent.type.name === "paragraph" && b.parent.type.name === "paragraph" &&
              a.sameParent(tr.before.resolve(to)) && b.sameParent(tr.doc.resolve(end));
          });
          if (inline) return { ...previous, marks: previous.marks.map(tr.mapping, tr.doc) };
        }
        let folded = previous.folded;
        if (tr.docChanged && folded.length) {
          folded = folded.map(pos => tr.mapping.map(pos)).filter(pos => tr.doc.nodeAt(pos)?.type.name === "heading");
        }
        if (folded.length && tr.selectionSet && !changes) {
          const { from, to } = tr.selection;
          folded = folded.filter(pos => {
            const heading = tr.doc.nodeAt(pos)!;
            const start = pos + heading.nodeSize;
            if (to < start) return true;
            let end = tr.doc.content.size;
            tr.doc.nodesBetween(start, end, (node, offset) => {
              if (node.type.name === "heading" && node.attrs.level <= heading.attrs.level) end = Math.min(end, offset);
              return false;
            });
            return from >= end;
          });
          if (!tr.docChanged && folded.length === previous.folded.length) return previous;
        }
        return decorate(tr.doc, { ...previous, folded, ...changes });
      },
    },
    props: {
      decorations: state => reading.getState(state)?.marks,
      handleKeyDown(view, event) {
        if (event.key !== "Backspace" && event.key !== "Delete") return false;
        const { state } = view;
        const data = reading.getState(state);
        if (!data?.folded.length || data.term || !state.selection.empty) return false;
        const { $from } = state.selection;
        if ($from.depth !== 1) return false;
        const boundary = event.key === "Delete" ? $from.after(1) : $from.before(1);
        if (event.key === "Delete" ? $from.parentOffset !== $from.parent.content.size : $from.parentOffset !== 0) return false;
        // First reveal a hidden neighbour instead of joining it invisibly.
        if (!data.marks.find(boundary, boundary).some(d => d.spec.folded)) return false;
        view.dispatch(state.tr.setMeta(reading, { folded: [] }));
        return true;
      },
    },
  })],
});

export function updateReading(editor: Editor, changes: Partial<ReadingOptions>) {
  editor.view.dispatch(editor.state.tr.setMeta(reading, changes));
}

export function jumpTo(editor: Editor, pos: number) {
  updateReading(editor, { folded: [], term: "" });
  const target = editor.view.nodeDOM(pos);
  if (target instanceof Element) target.scrollIntoView({ block: "center" });
  editor.commands.setTextSelection(Math.min(pos + 1, editor.state.doc.content.size));
}
