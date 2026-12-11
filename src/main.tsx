import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import { MainWindow } from "./windows/MainWindow";
import { QuickCaptureWindow } from "./windows/QuickCaptureWindow";
import { PinnedNoteWindow } from "./windows/PinnedNoteWindow";
import { restoreCachedAppearance } from "./lib/appearance";

restoreCachedAppearance();

function RootRouter() {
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
    <RootRouter />
  </StrictMode>
);
