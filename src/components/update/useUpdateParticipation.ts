import { useCallback, useLayoutEffect, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { disposeTauriListeners, isTauriRuntime } from "@/lib/tauri";
import { createUpdateParticipant } from "@/lib/appUpdateParticipation";

const blockedEvents = [
  "keydown", "keyup", "keypress", "beforeinput", "paste", "cut", "drop", "dragstart",
  "pointerdown", "pointermove", "mousedown", "click", "auxclick", "dblclick", "contextmenu",
  "touchstart", "touchmove", "submit", "reset",
];

function freezeDocument() {
  const { body, activeElement } = document;
  // Top-layer modal dialogs escape ancestor inertness.
  const nodes = [body, ...document.querySelectorAll<HTMLElement>("dialog[open]")].filter((node) => !node.inert);
  for (const node of nodes) node.inert = true;
  return () => {
    for (const node of nodes) node.inert = false;
    if (document.hasFocus() && document.activeElement === body && activeElement instanceof HTMLElement && activeElement.isConnected) {
      activeElement.focus({ preventScroll: true });
    }
  };
}

export function useUpdateParticipation(options: {
  hasPendingWork: () => boolean;
  flush: () => Promise<boolean>;
}) {
  const latest = useRef(options);
  const participant = useRef<ReturnType<typeof createUpdateParticipant> | null>(null);
  useLayoutEffect(() => { latest.current = options; });

  useLayoutEffect(() => {
    if (!isTauriRuntime()) return;
    let compositionTarget: Node | null = null;
    let disposed = false;
    const onComposition = (event: Event) => {
      compositionTarget = event.target instanceof Node ? event.target : null;
    };
    const endComposition = () => { compositionTarget = null; };
    const session = createUpdateParticipant({
      canPrepare: () => !compositionTarget?.isConnected && !latest.current.hasPendingWork(),
      makeInert: freezeDocument,
      flush: () => latest.current.flush(),
      confirm: (attemptId, ready) => invoke<void>("confirm_update_ready", { attemptId, ready }),
    });
    participant.current = session;

    const block = (event: Event) => {
      if (!session.isFrozen()) return;
      const continuingComposition = compositionTarget === event.target &&
        (event instanceof KeyboardEvent || event instanceof InputEvent) && event.isComposing;
      if (continuingComposition && event.type === "beforeinput") return;
      if (!continuingComposition && event.cancelable) event.preventDefault();
      event.stopImmediatePropagation();
    };
    const capture = { capture: true, passive: false };
    for (const type of blockedEvents) window.addEventListener(type, block, capture);
    window.addEventListener("compositionstart", onComposition, true);
    window.addEventListener("compositionupdate", onComposition, true);
    window.addEventListener("compositionend", endComposition, true);

    // Subscribe to cancellation first so a fast timeout cannot strand a frozen window.
    const cancel = listen<string>("fleeting://cancel-update", ({ payload }) => {
      if (!disposed) session.cancel(payload);
    });
    const prepare = cancel.then(async () => {
      if (disposed) return () => {};
      return getCurrentWebviewWindow().listen<string>("fleeting://prepare-update", ({ payload }) => {
        if (!disposed) void session.prepare(payload);
      });
    });
    const unsubscribe = disposeTauriListeners(cancel, prepare);
    return () => {
      disposed = true;
      unsubscribe();
      session.reset();
      participant.current = null;
      for (const type of blockedEvents) window.removeEventListener(type, block, true);
      window.removeEventListener("compositionstart", onComposition, true);
      window.removeEventListener("compositionupdate", onComposition, true);
      window.removeEventListener("compositionend", endComposition, true);
    };
  }, []);

  return useCallback(() => participant.current?.isFrozen() ?? false, []);
}