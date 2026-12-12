import Image from "@tiptap/extension-image";
import { TableKit } from "@tiptap/extension-table";
import { CodeBlockLowlight } from "@tiptap/extension-code-block-lowlight";
import { createLowlight } from "lowlight";
import javascript from "highlight.js/lib/languages/javascript";
import typescript from "highlight.js/lib/languages/typescript";
import python from "highlight.js/lib/languages/python";
import rust from "highlight.js/lib/languages/rust";
import css from "highlight.js/lib/languages/css";
import xml from "highlight.js/lib/languages/xml";
import json from "highlight.js/lib/languages/json";
import sql from "highlight.js/lib/languages/sql";
import bash from "highlight.js/lib/languages/bash";

const languages = { javascript, typescript, python, rust, css, xml, json, sql, bash };
export const codeLanguages = Object.keys(languages);
export const MarkdownImage = Image.extend({
  parseMarkdown(token, helpers) {
    return helpers.createNode("image", {
      src: token.href, title: token.title, alt: String(token.text ?? "").replace(/\\\\/g, "\\"),
    });
  },
  renderMarkdown(node) {
    const alt = String(node.attrs?.alt ?? "").replace(/[\r\n]+/g, " ").replace(/[\\[\]]/g, "\\$&");
    const title = node.attrs?.title ? ' "' + node.attrs.title.replace(/"/g, '\\"') + '"' : "";
    return "![" + alt + "](" + node.attrs?.src + title + ")";
  },
});

export function webLink(input: string) {
  if (!/^https?:\/\/[^\s]+$/i.test(input)) return null;
  try {
    // Unbalanced parentheses end an inline Markdown link in the middle of its URL.
    return new URL(input).href.replaceAll("(", "%28").replaceAll(")", "%29");
  } catch { return null; }
}

const PortableCode = CodeBlockLowlight.extend({
  renderMarkdown(node, helpers) {
    const code = node.content ? helpers.renderChildren(node.content) : "";
    const tick = String.fromCharCode(96);
    let width = 3;
    for (const match of code.matchAll(/`{3,}/g)) width = Math.max(width, match[0].length + 1);
    const fence = tick.repeat(width);
    return [fence + (node.attrs?.language || ""), code, fence].join("\n");
  },
});

export const richFormats = [TableKit, PortableCode.configure({
  lowlight: createLowlight(languages),
  HTMLAttributes: { spellcheck: "false" },
})];

export function slashQuery(text: string) {
  return /^\/([\p{L}\d_-]{0,32})$/u.exec(text)?.[1];
}

export function localDay(time = new Date()) {
  return [time.getFullYear(), String(time.getMonth() + 1).padStart(2, "0"),
    String(time.getDate()).padStart(2, "0")].join("-");
}

export function fillTemplate(text: string, time = new Date()) {
  return text.replaceAll("{{date}}", localDay(time))
    .replaceAll("{{time}}", time.toTimeString().slice(0, 5));
}

export function pastedTable(text: string) {
  if (!text.includes("\t") || !text.includes("\n")) return;
  const rows = text.replace(/\r/g, "").replace(/\n$/, "").split("\n").map(row => row.split("\t"));
  if (rows.length < 2 || rows.length > 500 || rows[0].length > 40 ||
      rows.some(row => row.length !== rows[0].length)) return;
  return { type: "table", content: rows.map((row, i) => ({
    type: "tableRow", content: row.map(value => ({
      type: i ? "tableCell" : "tableHeader",
      content: [{ type: "paragraph", content: value ? [{ type: "text", text: value }] : [] }],
    })),
  })) };
}
