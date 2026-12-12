/// <reference types="vite/client" />
import { createWorker, OEM } from "tesseract.js";
import workerUrl from "tesseract.js/dist/worker.min.js?url";
import coreUrl from "tesseract.js-core/tesseract-core-lstm.wasm.js?url";
import english from "@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz?url";
import chinese from "@tesseract.js-data/chi_sim/4.0.0_best_int/chi_sim.traineddata.gz?url";

export async function recognizeImage(src: string, signal: AbortSignal) {
  const load = async (url: string) => {
    const res = await fetch(url, { signal });
    if (!res.ok) throw new Error("Missing OCR asset");
    return new Uint8Array(await res.arrayBuffer());
  };
  const [core, script, eng, chi] = await Promise.all([coreUrl, workerUrl, english, chinese].map(load));
  // WKWebView workers cannot reliably import scripts from a custom app URL.
  // Both scripts and both dictionaries come from the installed bundle.
  // Tesseract.js 6 accepts in-memory dictionaries for loadLanguage, but
  // initialize joins their byte arrays as filenames. Pass just the codes there.
  const initLanguages = `self.addEventListener("message", ({ data }) => {
    if (data.action === "initialize") data.payload.langs = "chi_sim+eng";
  });`;
  const url = URL.createObjectURL(new Blob([core, "\n;\n", initLanguages, script], { type: "text/javascript" }));
  try {
    const worker = await createWorker([{ code: "chi_sim", data: chi }, { code: "eng", data: eng }],
      OEM.LSTM_ONLY, { workerPath: url, workerBlobURL: false, corePath: coreUrl, cacheMethod: "none",
        errorHandler: () => {} });
    try {
      signal.throwIfAborted();
      const result = await worker.recognize(src);
      return result.data.text.trim();
    } finally {
      await worker.terminate();
    }
  } finally {
    URL.revokeObjectURL(url);
  }
}
