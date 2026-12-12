import { lazy, StrictMode, Suspense, useEffect } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import { QuickCaptureWindow } from "./windows/QuickCaptureWindow";
import { installTooltips } from "./lib/tooltip";
import { restoreCachedAppearance } from "./lib/appearance";

restoreCachedAppearance();

// Keep the prewarmed capture window independent of workspace-only modules.
const MainWindow = lazy(() => import("./windows/MainWindow").then(m => ({ default: m.MainWindow })));
const PinnedNoteWindow = lazy(() => import("./windows/PinnedNoteWindow").then(m => ({ default: m.PinnedNoteWindow })));

function RootRouter() {
  useEffect(installTooltips, []);
  const params = new URLSearchParams(window.location.search);
  const windowType = params.get("window") || "main";
  const noteId = params.get("noteId") || "";

  if (windowType === "quick") {
    return <QuickCaptureWindow />;
  }
  if (windowType === "pin" && noteId) {
    return <PinnedNoteWindow noteId={noteId} />;
  }
  return <MainWindow />;
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Suspense fallback={null}><RootRouter /></Suspense>
  </StrictMode>
);
