import { ReactNodeViewRenderer } from "@tiptap/react";
import { TableKit } from "@tiptap/extension-table";
import { CodeBlockLowlight } from "@tiptap/extension-code-block-lowlight";
import { createLowlight } from "lowlight";
import javascript from "highlight.js/lib/languages/javascript";
import typescript from "highlight.js/lib/languages/typescript";
import python from "highlight.js/lib/languages/python";
import rust from "highlight.js/lib/languages/rust";
import go from "highlight.js/lib/languages/go";
import java from "highlight.js/lib/languages/java";
import c from "highlight.js/lib/languages/c";
import cpp from "highlight.js/lib/languages/cpp";
import swift from "highlight.js/lib/languages/swift";
import css from "highlight.js/lib/languages/css";
import xml from "highlight.js/lib/languages/xml";
import json from "highlight.js/lib/languages/json";
import yaml from "highlight.js/lib/languages/yaml";
import sql from "highlight.js/lib/languages/sql";
import bash from "highlight.js/lib/languages/bash";
import markdown from "highlight.js/lib/languages/markdown";
import diff from "highlight.js/lib/languages/diff";
import { CodeBlockView } from "./CodeBlockView";

const languages = {
  javascript,
  typescript,
  python,
  rust,
  go,
  java,
  c,
  cpp,
  swift,
  css,
  xml,
  json,
  yaml,
  sql,
  bash,
  markdown,
  diff,
};

function renderFencedCode(
  node: { attrs?: Record<string, unknown>; content?: unknown },
  helpers: { renderChildren: (content: never) => string },
) {
  const code = node.content ? helpers.renderChildren(node.content as never) : "";
  const tick = String.fromCharCode(96);
  let width = 3;
  for (const match of code.matchAll(/`{3,}/g)) width = Math.max(width, match[0].length + 1);
  const fence = tick.repeat(width);
  return [fence + (node.attrs?.language || ""), code, fence].join("\n");
}

const PortableCode = CodeBlockLowlight.extend({
  renderMarkdown(node, helpers) {
    return renderFencedCode(node, helpers);
  },
  addNodeView() {
    return ReactNodeViewRenderer(CodeBlockView);
  },
});

export const richFormats = [
  TableKit,
  PortableCode.configure({
    lowlight: createLowlight(languages),
    HTMLAttributes: { spellcheck: "false" },
  }),
];
