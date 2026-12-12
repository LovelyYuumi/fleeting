import { useRef, type ReactNode } from "react";
import { X } from "lucide-react";
import { useModalDialog } from "@/lib/dialogDismiss";

export function PaneDrawer({ title, closeLabel, onClose, children }: {
  title: string;
  closeLabel: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useModalDialog(ref, true, onClose);
  return (
    <dialog ref={ref} aria-label={title} className="pane-drawer"
      {...({ closedby: "any" } as Record<string, string>)}>
      <div className="flex h-11 items-center justify-between px-3 text-sm font-medium">
        {title}
        <button type="button" onClick={onClose} className="flex size-8 items-center justify-center" aria-label={closeLabel} data-shortcut="Esc"><X size={16} /></button>
      </div>
      <div className="min-h-0 flex-1">{children}</div>
    </dialog>
  );
}
