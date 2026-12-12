import { describe, it, expect } from "vitest";
import { inspectorWidth, workspaceLayout } from "./workspaceLayout";
import { buildTagTree } from "./tagTree";
import en from "@/i18n/en-US.json";
import zh from "@/i18n/zh-CN.json";

describe("workspace", () => {
  it("keeps the editor and inspector usable at every split and breakpoint", () => {
    for (const width of [760, 820, 971, 972, 979, 980, 1147, 1148, 1180, 1260, 1440]) {
      for (const left of [176, 192, 290]) {
        for (const list of [228, 280, 390]) {
          for (const showLeft of [false, true]) for (const showList of [false, true]) {
            for (const details of [false, true]) {
              const layout = workspaceLayout(width, left, list, showLeft, showList, details);
              const editor = width - layout.listWidth - layout.leftWidth - (details ? inspectorWidth : 0);
              expect(editor).toBeGreaterThanOrEqual(480);
              expect(layout.leftWidth === 0 || layout.leftWidth >= 176).toBe(true);
              expect(layout.listWidth === 0 || layout.listWidth >= 228).toBe(true);
            }
          }
        }
      }
    }
  });

  it("restores preferred widths and moves navigation to drawers only when necessary", () => {
    expect(workspaceLayout(1180, 192, 280, true, true, true)).toMatchObject({ leftWidth: 192, listWidth: 244 });
    expect(workspaceLayout(1180, 192, 280, true, true, false)).toMatchObject({ leftWidth: 192, listWidth: 280 });
    expect(workspaceLayout(972, 192, 280, true, true, true)).toMatchObject({ leftDocked: false, listWidth: 228 });
    expect(workspaceLayout(760, 192, 280, true, true, true)).toMatchObject({ listDocked: false, listWidth: 0 });
    expect(workspaceLayout(760, 192, 280, true, true)).toMatchObject({ leftWidth: 0, listWidth: 280 });
  });

  it("uses authoritative ancestor counts instead of summing siblings", () => {
    const [parent] = buildTagTree([
      { name: "声音/海浪", count: 1, totalCount: 1 },
      { name: "声音", count: 0, totalCount: 1 },
      { name: "声音/风", count: 1, totalCount: 1 },
    ]);
    expect(parent.totalCount).toBe(1);
    expect(parent.children).toHaveLength(2);
  });

  it("keeps both dictionaries and their interpolation arguments aligned", () => {
    function keys(dict: unknown): unknown {
      if (typeof dict === "string") return dict.match(/\{\w+\}/g)?.sort() ?? [];
      return Object.fromEntries(Object.entries(dict as object).map(([k, v]) => [k, keys(v)]));
    }
    expect(keys(zh)).toEqual(keys(en));
  });
});
