import { expect, it } from "vitest";
import { panelPosition } from "./writingPanel";

it("constrains a slash menu to the free space next to the caret", () => {
  const caret = { left: 420, right: 420, top: 65, bottom: 90 };
  const panel = panelPosition(caret, caret, 226, 340, { width: 460, height: 200 }, false);
  expect(panel.left + 226).toBeLessThan(caret.left);
  expect(panel.top + panel.maxHeight).toBeLessThanOrEqual(192);
  expect(panel.left + 226).toBeLessThanOrEqual(452);
});

it("uses the larger vertical gap when neither side fits", () => {
  const caret = { left: 230, right: 230, top: 65, bottom: 90 };
  const panel = panelPosition(caret, caret, 226, 340, { width: 460, height: 200 }, false);
  expect(panel.top).toBeGreaterThan(caret.bottom);
  expect(panel.top + panel.maxHeight).toBeLessThanOrEqual(192);
});

it("slides beside the cursor on compact capture windows", () => {
  const caret = { left: 25, right: 25, top: 65, bottom: 85 };
  const panel = panelPosition(caret, caret, 226, 300, { width: 460, height: 157 }, false);
  expect(panel.left).toBeGreaterThan(caret.right);
  expect(panel.top + panel.maxHeight).toBeLessThanOrEqual(157);
});

it("centers a selection toolbar and flips it above the selected lines", () => {
  const a = { left: 220, right: 220, top: 260, bottom: 280 };
  const b = { left: 340, right: 340, top: 310, bottom: 330 };
  const pos = panelPosition(a,b,200,36,{ width: 560, height: 350 },true);
  expect(pos.left).toBe(180);
  expect(pos.top + 36).toBeLessThan(a.top);
});
