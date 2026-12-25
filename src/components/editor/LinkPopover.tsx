import { useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { Copy, ExternalLink, Pencil, Unlink } from "lucide-react";
import { panelPosition } from "./writingPanel";

interface LinkPopoverProps {
  href: string;
  anchorRect: DOMRect;
  editable: boolean;
  t: (key: string) => string;
  onOpen: () => void;
  onEdit: () => void;
  onCopy: () => void;
  onUnlink: () => void;
  onClose: () => void;
}

export function LinkPopover({
  href,
  anchorRect,
  editable,
  t,
  onOpen,
  onEdit,
  onCopy,
  onUnlink,
  onClose,
}: LinkPopoverProps) {
  const ref = useRef<HTMLDivElement>(null);
  const isNoteLink = /^\.\/note-[a-f0-9-]{36}\.md$/i.test(href);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const pos = panelPosition(
      anchorRect,
      anchorRect,
      rect.width,
      rect.height,
      { width: window.innerWidth, height: window.innerHeight },
      true,
    );
    el.style.left = `${pos.left}px`;
    el.style.top = `${pos.top}px`;

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    const onPointerDown = (e: PointerEvent) => {
      if (e.target instanceof Node && !el.contains(e.target)) {
        onClose();
      }
    };
    const onScroll = (e: Event) => {
      if (!(e.target instanceof Node) || !el.contains(e.target)) {
        onClose();
      }
    };
    const onDismiss = () => onClose();
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onDismiss);
    window.addEventListener("blur", onDismiss);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onDismiss);
      window.removeEventListener("blur", onDismiss);
    };
  }, [anchorRect, onClose]);

  return createPortal(
    <div
      ref={ref}
      role="toolbar"
      aria-label={t("write.link")}
      onMouseDown={(e) => e.preventDefault()}
      className="link-popover"
    >
      <span className="max-w-[180px] truncate px-1.5 text-[11.5px] text-[var(--text-secondary)]">
        {isNoteLink ? t("write.openNote") : href.replace(/^https?:\/\//, "")}
      </span>
      <span className="tool-divider" aria-hidden="true" />
      <button type="button" aria-label={t(isNoteLink ? "write.openNote" : "write.openExternal")} data-tooltip={t(isNoteLink ? "write.openNote" : "write.openExternal")} onClick={onOpen}>
        <ExternalLink size={13} />
      </button>
      <button type="button" aria-label={t("write.copyLink")} data-tooltip={t("write.copyLink")} onClick={onCopy}>
        <Copy size={13} />
      </button>
      {editable && (
        <>
          <button type="button" aria-label={t("write.editLink")} data-tooltip={t("write.editLink")} onClick={onEdit}>
            <Pencil size={13} />
          </button>
          <button type="button" aria-label={t("write.unlink")} data-tooltip={t("write.unlink")} onClick={onUnlink}>
            <Unlink size={13} />
          </button>
        </>
      )}
    </div>,
    document.body,
  );
}
