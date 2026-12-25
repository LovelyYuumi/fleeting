import { useState } from "react";
import { NodeViewContent, NodeViewWrapper, type NodeViewProps } from "@tiptap/react";
import { Check, Copy } from "lucide-react";
import { ThemedSelect } from "@/components/common/ThemedSelect";
import { codeLanguageLabels, codeLanguages } from "./formatting";
import { writeMarkdownToClipboard } from "./clipboard";
import { translate } from "@/i18n";
import { useSettingsStore } from "@/stores/useSettingsStore";

export function CodeBlockView({ node, updateAttributes }: NodeViewProps) {
  const language = useSettingsStore((s) => s.settings.language);
  const t = (k: string) => translate(language, k);
  const [copied, setCopied] = useState(false);
  const lang = String(node.attrs.language ?? "");

  const options = [
    { value: "", label: t("write.auto") },
    ...codeLanguages.map((value) => ({ value, label: codeLanguageLabels[value] ?? value })),
    ...(lang && !codeLanguages.includes(lang) ? [{ value: lang, label: lang }] : []),
  ];

  const handleCopy = () => {
    void writeMarkdownToClipboard(node.textContent).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    });
  };

  return (
    <NodeViewWrapper className="fleeting-code-block group relative my-3">
      <div
        contentEditable={false}
        className="code-block-toolbar absolute right-2 top-2 z-10 flex items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100"
      >
        <ThemedSelect
          label={t("write.language")}
          value={lang}
          options={options}
          className="code-lang-pill"
          onChange={(value) => updateAttributes({ language: value || null })}
        />
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={handleCopy}
          aria-label={t(copied ? "write.copied" : "write.copyCode")}
          data-tooltip={t(copied ? "write.copied" : "write.copyCode")}
          className="code-copy-btn"
        >
          {copied ? <Check size={13} /> : <Copy size={13} />}
        </button>
      </div>
      <pre spellCheck={false}>
        <NodeViewContent<"code"> as="code" />
      </pre>
    </NodeViewWrapper>
  );
}
