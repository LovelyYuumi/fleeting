import { useEffect, useId, useRef, useState } from "react";
import { SunMoon } from "lucide-react";
import type { ThemePreference } from "@/types";
import { ThemePicker } from "./ThemePicker";
import "./themePopover.css";

interface ThemePopoverProps {
  theme: ThemePreference;
  themeMotion: boolean;
  onThemeChange: (theme: ThemePreference) => Promise<unknown>;
  onThemeMotionChange: (motion: boolean) => Promise<unknown>;
  t: (key: string) => string;
}

export function ThemePopover({
  theme,
  themeMotion,
  onThemeChange,
  onThemeMotionChange,
  t,
}: ThemePopoverProps) {
  const id = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const [saveFailed, setSaveFailed] = useState(false);
  const label = t("settings.theme");

  function positionPopover() {
    const trigger = triggerRef.current;
    const popover = popoverRef.current;
    if (!trigger || !popover) return;

    const { right, top } = trigger.getBoundingClientRect();
    popover.style.setProperty("--theme-popover-anchor-right", `${right}px`);
    popover.style.setProperty("--theme-popover-anchor-top", `${top}px`);
  }

  useEffect(() => {
    function onResize() {
      if (popoverRef.current?.matches(":popover-open")) positionPopover();
    }
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  async function saveAppearance(save: () => Promise<unknown>) {
    setSaveFailed(false);
    try {
      await save();
    } catch {
      setSaveFailed(true);
    }
  }

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        title={label}
        aria-label={label}
        aria-haspopup="dialog"
        popoverTarget={id}
        onClick={(event) => {
          // Safari doesn't focus buttons on click; native Escape restores prior focus.
          event.currentTarget.focus({ preventScroll: true });
        }}
        className="theme-popover-trigger flex h-7 w-7 items-center justify-center rounded-lg transition-colors hover:bg-[var(--bg-hover)] focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
      >
        <SunMoon size={14} aria-hidden="true" />
      </button>
      <div
        ref={popoverRef}
        id={id}
        popover="auto"
        role="dialog"
        aria-label={label}
        className="theme-popover fleeting-scroll"
        onBeforeToggle={(event) => {
          if (event.newState === "open") positionPopover();
        }}
        onToggle={(event) => {
          if (event.newState === "open") {
            const selected = event.currentTarget.querySelector<HTMLInputElement>('input[type="radio"]:checked');
            selected?.focus();
          }
        }}
      >
        <ThemePicker
          theme={theme}
          motion={themeMotion}
          onChange={(next) => void saveAppearance(() => onThemeChange(next))}
          onMotionChange={(next) => void saveAppearance(() => onThemeMotionChange(next))}
          t={t}
        />
        {saveFailed && (
          <p className="mt-2 text-xs text-[var(--danger)]" role="alert">
            {t("settings.themeSaveFailed")}
          </p>
        )}
      </div>
    </>
  );
}
