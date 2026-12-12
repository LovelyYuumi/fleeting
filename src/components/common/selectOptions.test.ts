import { describe, expect, it } from "vitest";
import { stepOption } from "./selectOptions";
import { panelPosition } from "../editor/writingPanel";

describe("themed selects", () => {
  const options = [
    { value: "", label: "自动识别" },
    { value: "js", label: "JavaScript" },
    { value: "missing", label: "不可用", disabled: true },
    { value: "json", label: "JSON" },
  ];

  it("skips unavailable options and wraps in either direction", () => {
    expect(stepOption(options, 1, 1)).toBe(3);
    expect(stepOption(options, 3, -1)).toBe(1);
    expect(stepOption(options, 0, -1)).toBe(3);
    expect(stepOption(options, 3, 1)).toBe(0);
    expect(stepOption([options[2]], -1, 1)).toBe(-1);
    expect(stepOption([], -1, 1)).toBe(-1);
  });

  it("supports keyboard prefix matching without selecting a missing target", () => {
    expect(stepOption(options, -1, 1, "j")).toBe(1);
    expect(stepOption(options, 1, 1, "j")).toBe(3);
    expect(stepOption(options, -1, 1, "jso")).toBe(3);
    expect(stepOption(options, -1, 1, "不")).toBe(-1);
  });

  it.each([[460, 200], [620, 300], [760, 520], [1180, 760]])(
    "opens inside the %i × %i viewport and clears the trigger", (width, height) => {
      const header = { top: 12, bottom: 40, left: width - 118, right: width - 8 };
      const footer = { top: height - 38, bottom: height - 10, left: 6, right: 96 };
      const capture = panelPosition(header, header, 312, 400, { width, height }, true);
      const code = panelPosition(footer, footer, 174, 332, { width, height }, true);
      expect(capture.top).toBeGreaterThan(header.bottom);
      expect(capture.left + 312).toBeLessThanOrEqual(width - 8);
      expect(capture.top + Math.min(capture.maxHeight, 400)).toBeLessThanOrEqual(height - 8);
      expect(code.left).toBeGreaterThanOrEqual(8);
      expect(code.top).toBeGreaterThanOrEqual(8);
      expect(code.top + Math.min(code.maxHeight, 332)).toBeLessThan(footer.top);
    },
  );
});
