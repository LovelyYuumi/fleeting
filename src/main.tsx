import { lazy, StrictMode, Suspense, useEffect } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import { QuickCaptureWindow } from "./windows/QuickCaptureWindow";
import { installTooltips } from "./lib/tooltip";
import { installWindowVisibilityPause, restoreCachedAppearance } from "./lib/appearance";
import { api, isTauriRuntime } from "./lib/tauri";

restoreCachedAppearance();

// Keep the prewarmed capture window independent of workspace-only modules.
const MainWindow = lazy(() => import("./windows/MainWindow").then(m => ({ default: m.MainWindow })));
const PinnedNoteWindow = lazy(() => import("./windows/PinnedNoteWindow").then(m => ({ default: m.PinnedNoteWindow })));

function RootRouter() {
  const params = new URLSearchParams(window.location.search);
  const windowType = params.get("window") || "main";
  const noteId = params.get("noteId") || "";

  useEffect(installTooltips, []);
  useEffect(() => installWindowVisibilityPause((cb) => {
    if (!isTauriRuntime()) return () => {};
    let active = true;
    const unlistenPromise = api.onWindowVisibility((visible) => {
      if (active) cb(visible);
    });
    return () => {
      active = false;
      void unlistenPromise.then((unlisten) => unlisten(), () => {});
    };
  }, windowType !== "quick"), [windowType]);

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
