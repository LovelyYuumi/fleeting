import zhCN from "./zh-CN.json";
import enUS from "./en-US.json";
import type { LanguageCode } from "@/types";

const dicts: Record<LanguageCode, Record<string, unknown>> = {
  "zh-CN": zhCN,
  "en-US": enUS,
};

export function translate(
  lang: LanguageCode,
  key: string,
  vars?: Record<string, string | number>
): string {
  const dict = dicts[lang] ?? dicts["zh-CN"];
  const parts = key.split(".");
  let current: unknown = dict;
  for (const part of parts) {
    if (current && typeof current === "object" && part in (current as Record<string, unknown>)) {
      current = (current as Record<string, unknown>)[part];
    } else {
      return key;
    }
  }
  let text = typeof current === "string" ? current : key;
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      text = text.replaceAll(`{${k}}`, String(v));
    }
  }
  return text;
}
