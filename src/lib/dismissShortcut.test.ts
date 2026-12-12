import { expect, it } from "vitest";
import { isDismissKey } from "./dismissShortcut";

const escape = {
  key: "Escape", keyCode: 27, isComposing: false, defaultPrevented: false, repeat: false,
  ctrlKey: false, metaKey: false, shiftKey: false, altKey: false,
};

it("accepts plain Escape and the platform close shortcut", () => {
  for (const mac of [true, false]) {
    expect(isDismissKey(escape, mac)).toBe(true);
    expect(isDismissKey({ ...escape, key: "w", metaKey: true }, mac)).toBe(mac);
    expect(isDismissKey({ ...escape, key: "w", ctrlKey: true }, mac)).toBe(!mac);
  }
});

it("leaves composition, nested UI, other shortcuts and held Escape alone", () => {
  for (const change of [
    { isComposing: true }, { keyCode: 229 }, { defaultPrevented: true }, { repeat: true },
    { key: "Enter" }, { ctrlKey: true }, { metaKey: true }, { altKey: true }, { shiftKey: true },
    { key: "w", metaKey: true, shiftKey: true },
  ]) expect(isDismissKey({ ...escape, ...change }, true)).toBe(false);
});
