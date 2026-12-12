import { describe, expect, it } from "vitest";
import { placeTooltip } from "./tooltip";

const quick = { left: 0, top: 0, width: 460, height: 200 };
const button = { left: 180, top: 9, width: 32, height: 32 };
const tip = { width: 176, height: 56 };

describe("tooltip placement", () => {
  it("clears the top toolbar and the bottom editor controls", () => {
    expect(placeTooltip(button, tip, quick)).toEqual({ left: 108, top: 49 });
    expect(placeTooltip({ ...button, top: 160 }, tip, quick)).toEqual({ left: 108, top: 96 });
  });

  it("keeps wrapped labels inside all corners of a zoomed pinned window", () => {
    const viewport = { left: 22, top: 10, width: 260, height: 220 };
    for (const left of [22, 250]) {
      for (const top of [10, 198]) {
        const pos = placeTooltip({ ...button, left, top }, { width: 244, height: 75 }, viewport);
        expect(pos.left).toBe(30);
        expect(pos.top).toBe(top === 10 ? 50 : 115);
      }
    }
  });

  it("moves to the free side of a tall divider", () => {
    const divider = { left: 80, top: 52, width: 5, height: 148 };
    expect(placeTooltip(divider, tip, quick)).toEqual({ left: 93, top: 98 });
    expect(placeTooltip({ ...divider, left: 344 }, tip, quick)).toEqual({ left: 160, top: 98 });
  });

  it("keeps the tip in view even when the anchor fills the viewport", () => {
    expect(placeTooltip(quick, tip, quick)).toEqual({ left: 142, top: 136 });
  });
});
