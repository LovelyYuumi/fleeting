import { useState } from "react";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { NOTE_EDIT_CONFLICT, type NoteSave } from "@/lib/noteSave";

interface NoteSaveStatusProps {
  editor: NoteSave;
  state: ReturnType<NoteSave["getSnapshot"]>;
  t: (key: string, vars?: Record<string, string | number>) => string;
}

export function NoteSaveStatus({ editor, state, t }: NoteSaveStatusProps) {
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const { phase, reason, operation, copySaved } = state;
  const detail = reason === NOTE_EDIT_CONFLICT ? t("editor.saveConflict") : reason;
  const message = operation || phase === "saving" ? t("editor.saving")
    : phase === "error" ? t("editor.saveFailed", { reason: detail ?? "" })
    : phase === "conflict" ? (copySaved ? t("editor.copySaved") : t("editor.saveConflict"))
    : t("editor.saved");

  return (
    <div className="flex flex-wrap items-center justify-end gap-x-2 gap-y-1 px-2 py-1 text-[11.5px]"
      style={{ color: phase === "error" || phase === "conflict" ? "var(--danger)" : "var(--text-muted)" }}>
      <span role="status" className="break-words">{message}</span>
      {phase === "error" && (
        <button type="button" className="underline" onClick={() => void editor.flush()}>
          {t("editor.retrySave")}
        </button>
      )}
      {phase === "conflict" && (
        <>
          {reason && !operation && (
            <span role="alert" className="break-words">{t("editor.conflictActionFailed", { reason: detail ?? "" })}</span>
          )}
          {!copySaved && (
            <button type="button" disabled={operation !== null} className="underline disabled:opacity-50"
              onClick={() => void editor.saveAsCopy()}>
              {t("editor.saveAsCopy")}
            </button>
          )}
          <button type="button" disabled={operation !== null} className="underline disabled:opacity-50"
            onClick={() => setConfirmDiscard(true)}>
            {t("editor.discardAndReload")}
          </button>
          <ConfirmDialog open={confirmDiscard} destructive title={t("editor.discardAndReload")}
            message={t("editor.confirmDiscardConflict")} confirmLabel={t("editor.discardAndReload")}
            cancelLabel={t("common.cancel")} onCancel={() => setConfirmDiscard(false)}
            onConfirm={() => {
              setConfirmDiscard(false);
              void editor.discardAndReload();
            }} />
        </>
      )}
    </div>
  );
}
