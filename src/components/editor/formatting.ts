import Image from "@tiptap/extension-image";

export const codeLanguageLabels: Record<string, string> = {
  javascript: "JavaScript",
  typescript: "TypeScript",
  python: "Python",
  rust: "Rust",
  go: "Go",
  java: "Java",
  c: "C",
  cpp: "C++",
  swift: "Swift",
  css: "CSS",
  xml: "XML / HTML",
  json: "JSON",
  yaml: "YAML",
  sql: "SQL",
  bash: "Bash",
  markdown: "Markdown",
  diff: "Diff",
};

export const codeLanguages = Object.keys(codeLanguageLabels);

export const MarkdownImage = Image.extend({
  parseMarkdown(token, helpers) {
    return helpers.createNode("image", {
      src: token.href,
      title: token.title,
      alt: String(token.text ?? "").replace(/\\\\/g, "\\"),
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
  } catch {
    return null;
  }
}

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
  return {
    type: "table",
    content: rows.map((row, i) => ({
      type: "tableRow",
      content: row.map(value => ({
        type: i ? "tableCell" : "tableHeader",
        content: [{ type: "paragraph", content: value ? [{ type: "text", text: value }] : [] }],
      })),
    })),
  };
}
