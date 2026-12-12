import { useId, useLayoutEffect, useRef, useState } from "react";
import { Download, MoreHorizontal, Trash2 } from "lucide-react";
import { formatAccelerator } from "@/lib/platform";
import "./noteActions.css";

export function NoteActions({ t, onExport, onTrash }: {
  t: (key: string) => string;
  onExport: () => void;
  onTrash: () => void;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const id = useId();

  useLayoutEffect(() => {
    if (!open) return;
    menu.current?.querySelector("button")?.focus({ preventScroll: true });
    const close = () => setOpen(false);
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !menu.current?.contains(event.target) &&
          !trigger.current?.contains(event.target)) close();
    };
    document.addEventListener("pointerdown", outside, true);
    window.addEventListener("blur", close);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("blur", close);
    };
  }, [open]);

  function dismiss() {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }

  const actions = [
    { label: t("list.exportMd"), icon: Download, shortcut: "CmdOrCtrl+Shift+E", run: onExport },
    { label: t("list.moveToTrash"), icon: Trash2, shortcut: "CmdOrCtrl+Backspace", run: onTrash, danger: true },
  ];
  return (
    <div className="relative">
      <button ref={trigger} type="button" aria-haspopup="menu" aria-expanded={open}
        aria-controls={open ? id : undefined} aria-label={t("list.moreActions")}
        className="note-actions-trigger"
        onMouseDown={event => { if (open) event.preventDefault(); }}
        onClick={() => setOpen(value => !value)}
        onKeyDown={event => {
          if (event.key === "ArrowDown") {
            event.preventDefault();
            setOpen(true);
          }
        }}>
        <MoreHorizontal size={16} />
      </button>
      {open && <div id={id} ref={menu} role="menu" aria-label={t("list.moreActions")}
        className="note-actions-menu"
        onKeyDown={event => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            dismiss();
            return;
          }
          if (event.metaKey || event.ctrlKey || event.altKey) return;
          const buttons = Array.from(event.currentTarget.querySelectorAll("button"));
          const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
          const next = { ArrowDown: current + 1, ArrowUp: current - 1, Home: 0, End: buttons.length - 1 }[event.key];
          if (next === undefined) return;
          event.preventDefault();
          buttons[(next + buttons.length) % buttons.length].focus();
        }}
        onMouseDown={event => event.preventDefault()}
        onBlur={event => {
          if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
        }}>
        {actions.map(({ label, icon: Icon, shortcut, run, danger }) => (
          <button type="button" role="menuitem" tabIndex={-1} key={shortcut} data-danger={danger}
            onClick={() => { dismiss(); run(); }}>
            <Icon size={15} /><span>{label}</span><kbd>{formatAccelerator(shortcut)}</kbd>
          </button>
        ))}
      </div>}
    </div>
  );
}
