import { useId, useRef } from "react";
import { AlertTriangle } from "lucide-react";
import { useModalDialog } from "@/lib/dialogDismiss";

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel: string;
  destructive?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel,
  cancelLabel,
  destructive = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const titleId = useId();
  const descId = useId();

  useModalDialog(dialogRef, open, onCancel);

  return (
    <dialog
      ref={dialogRef}
      {...({ closedby: "any" } as Record<string, string>)}
      aria-labelledby={titleId}
      aria-describedby={descId}
      className="w-[400px] overflow-hidden"
    >
      <div className="p-5">
        <div className="flex items-start gap-3">
          {destructive && (
            <span
              className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl"
              style={{ background: "var(--danger-soft)", color: "var(--danger)" }}
            >
              <AlertTriangle size={18} />
            </span>
          )}
          <div className="min-w-0 flex-1">
            <h1
              id={titleId}
              className="text-[15px] font-semibold leading-snug"
              style={{ color: "var(--text-primary)" }}
            >
              {title}
            </h1>
            <p
              id={descId}
              className="mt-1.5 text-[13px] leading-relaxed"
              style={{ color: "var(--text-secondary)" }}
            >
              {message}
            </p>
          </div>
        </div>

        <div className="mt-5 flex items-center justify-end gap-2">
          <button
            type="button"
            autoFocus
            onClick={() => dialogRef.current?.close()}
            className="rounded-lg border px-3.5 py-1.5 text-[13px] font-medium transition-colors hover:bg-[var(--bg-hover)]"
            style={{
              borderColor: "var(--border-strong)",
              color: "var(--text-primary)",
            }}
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={() => {
              onConfirm();
              dialogRef.current?.close();
            }}
            className="rounded-lg px-3.5 py-1.5 text-[13px] font-medium transition-opacity hover:opacity-92"
            style={{
              background: destructive ? "var(--danger)" : "var(--accent)",
              color: destructive ? "var(--on-danger)" : "var(--on-accent)",
            }}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </dialog>
  );
}
