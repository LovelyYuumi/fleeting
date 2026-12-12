import { ThemedSelect } from "@/components/common/ThemedSelect";
import { ArrowDownToLine, Code2, Columns2, Copy, Minus, Plus, Rows2 } from "lucide-react";
import type { Editor } from "@tiptap/core";
import { codeLanguages } from "./formatting";
import { writeMarkdownToClipboard } from "./clipboard";

const languageLabels: Record<string, string> = {
  javascript: "JavaScript", typescript: "TypeScript", python: "Python", rust: "Rust",
  css: "CSS", xml: "XML", json: "JSON", sql: "SQL", bash: "Bash",
};

type Props = {
  editor: Editor;
  t: (key: string) => string;
  feedback: (text: string) => void;
  table: boolean;
  language: string;
};

export function ContextTools({ editor, t, feedback, table, language }: Props) {
  function continueBelow() {
    const { $to } = editor.state.selection;
    const after = $to.after(1);
    const next = editor.state.doc.nodeAt(after);
    const chain = editor.chain().focus();
    if (!next || next.type.name !== "paragraph") chain.insertContentAt(after, { type: "paragraph" });
    chain.setTextSelection(after + 1).scrollIntoView().run();
  }
  return <div className="context-strip" onMouseDown={e => {
    if ((e.target as Element).closest("button")) e.preventDefault();
  }}>
    {table ? <>
      <div className="tool-cluster">
        <Rows2 aria-hidden="true" />
        <button aria-label={t("write.row")} onClick={() => editor.chain().focus().addRowAfter().run()}><Plus /></button>
        <button aria-label={t("write.removeRow")} onClick={() => editor.chain().focus().deleteRow().run()}><Minus /></button>
      </div>
      <div className="tool-cluster">
        <Columns2 aria-hidden="true" />
        <button aria-label={t("write.col")} onClick={() => editor.chain().focus().addColumnAfter().run()}><Plus /></button>
        <button aria-label={t("write.removeCol")} onClick={() => editor.chain().focus().deleteColumn().run()}><Minus /></button>
      </div>
    </> : <>
      <button aria-label={t("editor.codeBlock")} aria-pressed="true" onClick={() => editor.chain().focus().toggleCodeBlock().run()}><Code2 /></button>
      <ThemedSelect label={t("write.language")} value={language}
        options={[
          { value: "", label: t("write.auto") },
          ...codeLanguages.map(value => ({ value, label: languageLabels[value] ?? value })),
          ...(language && !codeLanguages.includes(language) ? [{ value: language, label: language }] : []),
        ]}
        onChange={value => editor.chain().focus().updateAttributes("codeBlock", { language: value || null }).run()} />
      <button aria-label={t("write.copyCode")} onClick={() => void writeMarkdownToClipboard(editor.state.selection.$from.parent.textContent)
        .then(() => feedback(t("write.copied")), () => feedback(t("editor.copyMarkdownFailed")))}><Copy /></button>
    </>}
    <button aria-label={t("write.exitBlock")} onClick={continueBelow}><ArrowDownToLine /></button>
  </div>;
}
