import type { LanguageCode } from "@/types";

export function isMac(): boolean {
  if (typeof navigator === "undefined") return false;
  return /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);
}

/**
 * Formats a Tauri accelerator string (e.g. "Control+Alt+N", "CmdOrCtrl+Shift+B")
 * into platform-native glyphs ("⌃⌥N" on macOS, "Ctrl+Alt+N" on Windows).
 */
export function formatAccelerator(accelerator: string, mac = isMac()): string {
  if (!accelerator) return "";
  const parts = accelerator.split("+").map((p) => p.trim()).filter(Boolean);
  if (mac) {
    return parts
      .map((part) => {
        switch (part.toLowerCase()) {
          case "cmdorctrl":
          case "commandorcontrol":
          case "command":
          case "cmd":
          case "super":
          case "meta":
            return "⌘";
          case "control":
          case "ctrl":
            return "⌃";
          case "alt":
          case "option":
            return "⌥";
          case "shift":
            return "⇧";
          case "enter":
          case "return":
            return "↵";
          case "backspace":
          case "delete":
            return "⌫";
          case "space":
            return "Space";
          case "arrowup":
          case "up":
            return "↑";
          case "arrowdown":
          case "down":
            return "↓";
          default:
            return part.length === 1 ? part.toUpperCase() : part;
        }
      })
      .join(" ");
  }

  return parts
    .map((part) => {
      switch (part.toLowerCase()) {
        case "cmdorctrl":
        case "commandorcontrol":
        case "control":
        case "ctrl":
          return "Ctrl";
        case "alt":
        case "option":
          return "Alt";
        case "shift":
          return "Shift";
        case "command":
        case "cmd":
        case "super":
        case "meta":
          return "Win";
        case "enter":
        case "return":
          return "Enter";
        case "backspace":
          return "Backspace";
        case "delete":
          return "Delete";
        case "space":
          return "Space";
        case "arrowup":
        case "up":
          return "↑";
        case "arrowdown":
        case "down":
          return "↓";
        default:
          return part.length === 1 ? part.toUpperCase() : part;
      }
    })
    .join("+");
}

/**
 * Converts a browser KeyboardEvent into a valid Tauri global shortcut accelerator string.
 * Returns null if only modifier keys are pressed.
 */
export function keyboardEventToAccelerator(e: KeyboardEvent): string | null {
  const mods: string[] = [];
  if (e.ctrlKey) mods.push("Control");
  if (e.altKey) mods.push("Alt");
  if (e.shiftKey) mods.push("Shift");
  if (e.metaKey) mods.push("Super");

  const code = e.code;
  if (
    ["ControlLeft", "ControlRight", "AltLeft", "AltRight", "ShiftLeft", "ShiftRight", "MetaLeft", "MetaRight"].includes(
      code
    )
  ) {
    return null;
  }

  // Require at least one modifier for global shortcuts
  if (mods.length === 0) return null;

  let keyName: string | null = null;
  if (code.startsWith("Key")) {
    keyName = code.slice(3).toUpperCase();
  } else if (code.startsWith("Digit")) {
    keyName = code.slice(5);
  } else if (code === "Space") {
    keyName = "Space";
  } else if (/^F([1-9]|1[0-2])$/.test(code)) {
    keyName = code;
  } else if (["Backquote", "Minus", "Equal", "BracketLeft", "BracketRight", "Backslash", "Semicolon", "Quote", "Comma", "Period", "Slash"].includes(code)) {
    const map: Record<string, string> = {
      Backquote: "`",
      Minus: "-",
      Equal: "=",
      BracketLeft: "[",
      BracketRight: "]",
      Backslash: "\\",
      Semicolon: ";",
      Quote: "'",
      Comma: ",",
      Period: ".",
      Slash: "/",
    };
    keyName = map[code];
  }

  if (!keyName) return null;
  return [...mods, keyName].join("+");
}

export function formatRelativeTime(tsMs: number, lang: LanguageCode): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - tsMs) / 1000));
  if (diffSec < 45) {
    return lang === "zh-CN" ? "刚刚" : "Just now";
  }
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) {
    return lang === "zh-CN" ? `${diffMin} 分钟前` : `${diffMin}m ago`;
  }
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) {
    return lang === "zh-CN" ? `${diffHour} 小时前` : `${diffHour}h ago`;
  }
  const diffDay = Math.floor(diffHour / 24);
  if (diffDay < 7) {
    return lang === "zh-CN" ? `${diffDay} 天前` : `${diffDay}d ago`;
  }
  const d = new Date(tsMs);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

export function formatDateTime(tsMs: number, lang: LanguageCode): string {
  const d = new Date(tsMs);
  return new Intl.DateTimeFormat(lang === "zh-CN" ? "zh-CN" : "en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);
}
