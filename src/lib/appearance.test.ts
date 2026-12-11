import { afterEach, describe, expect, it, vi } from "vitest";
import { applyAppearance, oppositeColorScheme, resolveTheme, restoreCachedAppearance } from "./appearance";

function mockAppearance() {
  const dataset: DOMStringMap = {};
  const meta = { content: "light dark" };
  const saved = new Map<string, string>();
  vi.stubGlobal("document", { documentElement: { dataset }, querySelector: () => meta });
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => saved.get(key),
    setItem: (key: string, value: string) => saved.set(key, value),
    removeItem: (key: string) => saved.delete(key),
  });
  return { meta, dataset, saved };
}

afterEach(() => vi.unstubAllGlobals());

describe("Fleeting appearance", () => {
  it("pairs each illustrated theme with the correct native control scheme", () => {
    expect(["prism", "sakura", "sonar", "eclipse"].map(resolveTheme)).toEqual([
      { scheme: "dark", palette: "prism" },
      { scheme: "light", palette: "sakura" },
      { scheme: "dark", palette: "sonar" },
      { scheme: "dark", palette: "eclipse" },
    ]);
    expect(oppositeColorScheme("prism", false)).toBe("light");
    expect(oppositeColorScheme("sakura", true)).toBe("dark");
    expect(oppositeColorScheme("system", true)).toBe("light");
    expect(resolveTheme("unknown-theme")).toEqual({ scheme: "light dark", palette: null });
  });

  it("clears illustrated styles when returning to system without re-enabling motion", () => {
    const { dataset, meta, saved } = mockAppearance();
    applyAppearance("eclipse", false);
    expect(dataset).toEqual({ fleetingTheme: "eclipse", themeMotion: "off" });
    expect(meta.content).toBe("dark");
    applyAppearance("system", false);
    expect(dataset).toEqual({ themeMotion: "off" });
    expect(meta.content).toBe("light dark");
    expect(saved.has("fleeting-color-scheme")).toBe(false);
  });

  it("restores a cached palette and motion choice before settings load", () => {
    const { dataset, meta, saved } = mockAppearance();
    saved.set("fleeting-appearance", JSON.stringify({ theme: "sakura", motion: false }));
    restoreCachedAppearance();
    expect(dataset).toEqual({ fleetingTheme: "sakura", themeMotion: "off" });
    expect(meta.content).toBe("light");
  });
});
