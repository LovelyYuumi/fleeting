import type { ThemePreference } from "@/types";

const colorSchemeKey = "fleeting-color-scheme";
const appearanceKey = "fleeting-appearance";

export function resolveTheme(theme: unknown) {
  switch (theme) {
    case "prism":
    case "sonar":
    case "eclipse":
      return { scheme: "dark", palette: theme } as const;
    case "sakura":
      return { scheme: "light", palette: theme } as const;
    case "light":
    case "dark":
      return { scheme: theme, palette: null } as const;
    default:
      return { scheme: "light dark", palette: null } as const;
  }
}

export function oppositeColorScheme(theme: ThemePreference, systemIsDark: boolean): "light" | "dark" {
  const { scheme } = resolveTheme(theme);
  return (scheme === "dark" || (scheme === "light dark" && systemIsDark)) ? "light" : "dark";
}

function renderAppearance(theme: unknown, motion: boolean) {
  const { scheme, palette } = resolveTheme(theme);
  const { dataset } = document.documentElement;
  const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
  if (meta) meta.content = scheme;
  if (palette) dataset.fleetingTheme = palette;
  else delete dataset.fleetingTheme;
  if (motion) delete dataset.themeMotion;
  else dataset.themeMotion = "off";
  return scheme;
}

export function applyAppearance(theme: ThemePreference, motion: boolean) {
  const scheme = renderAppearance(theme, motion);
  try {
    if (scheme === "light dark") localStorage.removeItem(colorSchemeKey);
    else localStorage.setItem(colorSchemeKey, scheme);
    localStorage.setItem(appearanceKey, JSON.stringify({ theme, motion }));
  } catch {
    // SQLite remains authoritative when this webview has no local storage.
  }
}

export function restoreCachedAppearance() {
  try {
    const cached = localStorage.getItem(appearanceKey);
    if (!cached) return;
    const { theme, motion } = JSON.parse(cached);
    renderAppearance(theme, motion !== false);
  } catch {
    // The window will apply the saved settings when IPC completes.
  }
}

export function installWindowVisibilityPause(
  subscribeTauri?: (cb: (visible: boolean) => void) => () => void,
  initialVisible = true,
) {
  let hostVisible = initialVisible;
  const sync = () => {
    const hidden = document.hidden || !hostVisible;
    if (hidden) document.documentElement.dataset.windowHidden = "true";
    else delete document.documentElement.dataset.windowHidden;
  };
  document.addEventListener("visibilitychange", sync);
  const unsubscribe = subscribeTauri?.((visible) => {
    hostVisible = visible;
    sync();
  });
  sync();
  return () => {
    document.removeEventListener("visibilitychange", sync);
    unsubscribe?.();
    delete document.documentElement.dataset.windowHidden;
  };
}
