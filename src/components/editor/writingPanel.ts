// Coordinates are viewport-relative (the floating panel is fixed).
type Anchor = Pick<DOMRect, "left" | "top" | "bottom" | "right">;
export function panelPosition(start: Anchor, end: Anchor, width: number, height: number,
  viewport: { width: number; height: number }, selection: boolean) {
  const gutter = 8;
  const above = start.top - 2 * gutter;
  const below = viewport.height - end.bottom - 2 * gutter;
  const preferAbove = above >= height || (below < height && above > below);
  const available = Math.max(0, preferAbove ? above : below);
  if (!selection && available < 100 && start.bottom < viewport.height && height > available) {
    const right = start.right + 2 * gutter;
    const left = start.left - width - 2 * gutter;
    if (right + width <= viewport.width - gutter || left >= gutter) {
      const top = Math.max(gutter, start.top - 10);
      return {
        left: right + width <= viewport.width - gutter ? right : left,
        top, maxHeight: Math.max(48, viewport.height - top - gutter),
      };
    }
  }
  const maxHeight = Math.min(viewport.height - 2 * gutter, Math.max(48, available));
  const y = preferAbove ? start.top - gutter - Math.min(height, maxHeight) : end.bottom + gutter;
  const x = selection ? (start.left + end.right - width) / 2 : start.left;
  return {
    left: Math.max(gutter, Math.min(viewport.width - width - gutter, x)),
    top: Math.max(gutter, Math.min(y, viewport.height - Math.min(height, maxHeight) - gutter)),
    maxHeight,
  };
}
