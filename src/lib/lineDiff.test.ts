import { describe, expect, it } from "vitest";
import { computeLineDiff } from "./lineDiff";

describe("computeLineDiff", () => {
  it("returns empty for identical text", () => {
    expect(computeLineDiff("a\nb", "a\nb")).toEqual([]);
  });

  it("identifies separate edits without marking unchanged middle lines", () => {
    const a = ["h1", "p1", "p2", "p3", "p4", "p5", "p6", "p7", "p8", "end"].join("\n");
    const b = ["h1-new", "p1", "p2", "p3", "p4", "p5", "p6", "p7", "p8", "end-new"].join("\n");
    const diff = computeLineDiff(a, b, 1);
    expect(diff).toContainEqual({ kind: "removed", text: "h1", oldLine: 1 });
    expect(diff).toContainEqual({ kind: "added", text: "h1-new", newLine: 1 });
    expect(diff).toContainEqual({ kind: "gap", count: 6 });
    expect(diff).toContainEqual({ kind: "removed", text: "end", oldLine: 10 });
    expect(diff).toContainEqual({ kind: "added", text: "end-new", newLine: 10 });
    expect(diff.filter((line) => line.kind === "removed")).toHaveLength(2);
    expect(diff.filter((line) => line.kind === "added")).toHaveLength(2);
  });
});
