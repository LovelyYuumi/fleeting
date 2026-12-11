import { useId, type ReactNode } from "react";
import { Check, LaptopMinimal, Moon, Sun } from "lucide-react";
import type { ThemePreference } from "@/types";
import "./themePicker.css";

const baseThemes = [
  { id: "system", label: "settings.themeSystem", Icon: LaptopMinimal },
  { id: "light", label: "settings.themeLight", Icon: Sun },
  { id: "dark", label: "settings.themeDark", Icon: Moon },
] as const;

const illustratedThemes = [
  { id: "prism", label: "settings.themePrism" },
  { id: "sakura", label: "settings.themeSakura" },
  { id: "sonar", label: "settings.themeSonar" },
  { id: "eclipse", label: "settings.themeEclipse" },
] as const;

type IllustratedTheme = (typeof illustratedThemes)[number]["id"];

interface ThemePickerProps {
  theme: ThemePreference;
  motion: boolean;
  onChange: (theme: ThemePreference) => void;
  onMotionChange: (motion: boolean) => void;
  t: (key: string) => string;
}

export function ThemePicker({ theme, motion, onChange, onMotionChange, t }: ThemePickerProps) {
  const name = useId();

  return (
    <div className="space-y-3">
      <fieldset className="min-w-0">
        <legend className="pb-2 text-[13px] text-[var(--text-primary)]">{t("settings.theme")}</legend>
        <div className="grid grid-cols-3 gap-1.5">
          {baseThemes.map(({ id, label, Icon }) => {
            const Indicator = theme === id ? Check : Icon;
            return (
              <label key={id} className="theme-picker-option theme-picker-base">
                <input
                  type="radio"
                  className="sr-only"
                  name={name}
                  value={id}
                  checked={theme === id}
                  onChange={() => onChange(id)}
                />
                <Indicator size={14} aria-hidden="true" />
                <span>{t(label)}</span>
              </label>
            );
          })}
        </div>
        <div className="mt-2 grid grid-cols-2 gap-2">
          {illustratedThemes.map(({ id, label }) => (
            <label key={id} className="theme-picker-option theme-picker-tile">
              <input
                type="radio"
                className="sr-only"
                name={name}
                value={id}
                checked={theme === id}
                onChange={() => onChange(id)}
              />
              <ThemeSwatch theme={id} />
              <span className="theme-picker-caption">
                <span>{t(label)}</span>
                <Check size={14} aria-hidden="true" className="theme-picker-check" />
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <label className="theme-picker-motion relative flex cursor-pointer items-center justify-between gap-4 text-[var(--text-primary)]">
        <span>{t("settings.themeMotion")}</span>
        <input
          type="checkbox"
          role="switch"
          className="sr-only"
          checked={motion}
          onChange={(event) => onMotionChange(event.currentTarget.checked)}
        />
        <span className="theme-picker-motion-track" aria-hidden="true" />
      </label>
    </div>
  );
}

function ThemeSwatch({ theme }: { theme: IllustratedTheme }) {
  return (
    <span className="theme-picker-swatch" data-palette={theme} aria-hidden="true">
      <svg viewBox="0 0 224 66" preserveAspectRatio="xMaxYMid slice" focusable="false">
        {swatchArt[theme]}
      </svg>
      <span className="theme-picker-note">
        <span />
        <span />
        <span />
      </span>
    </span>
  );
}

const swatchArt: Record<IllustratedTheme, ReactNode> = {
  prism: (
    <>
      <path d="m45 61 94-31 75-34h21L154 39 69 70Z" fill="#8d70ff" opacity=".34" />
      <path d="m84 68 70-32 74-9v9l-63 8-50 26Z" fill="#71edff" opacity=".33" />
      <path d="M157 5 206 25 174 62 127 42Z" fill="#8c68f6" fillOpacity=".42" stroke="#c3b5ff" />
      <path d="m157 5 17 57-9-33-38 13m38-13 41-4" fill="none" stroke="#c5f6ff" strokeOpacity=".8" />
      <path d="m157 5 49 20-41 4Z" fill="#c8bcff" opacity=".5" />
      <path d="m206 25-32 37-9-33Z" fill="#64ddff" opacity=".43" />
      <path d="m165 29 59 14m-59-14 59-9M109 13l19 7" stroke="#a0f3ff" strokeOpacity=".5" />
    </>
  ),
  sakura: (
    <>
      <path d="M69 65c56 8 71-48 155-48M92 69c47 0 59-38 126-38" fill="none" stroke="#fff9ff" strokeOpacity=".76" />
      <path d="M155 45C137 34 134 19 142 7c10 2 17 11 17 20 3-8 12-13 20-10-1 15-10 25-24 28Z" fill="#fff6fc" fillOpacity=".78" stroke="#fff8fc" />
      <path d="M173 52c7-17 22-23 37-17-1 9-10 16-19 16 6 2 10 8 9 12-13 3-21-2-27-11Z" fill="#eb8fb3" fillOpacity=".63" stroke="#fff3fa" />
      <path d="M184 18c-2-10 4-16 15-17 2 8-4 16-15 17Zm-69 28c-11 1-18-4-20-12 10-2 18 3 20 12Z" fill="#fff6fc" fillOpacity=".85" />
      <path d="M152 41c-4-10-5-17-4-23m31 33c8-3 14-6 20-12" fill="none" stroke="#c76295" strokeOpacity=".48" />
    </>
  ),
  sonar: (
    <>
      <path d="M89 0v66m22-66v66m22-66v66m22-66v66m22-66v66m22-66v66m22-66v66M69 11h155M69 33h155M69 55h155" stroke="#6ce7ea" strokeOpacity=".15" />
      <path d="M177 33 203 0h20v8Z" fill="#62f5e1" opacity=".25" />
      <g fill="none" stroke="#6ce8ed">
        <circle cx="177" cy="33" r="15" opacity=".85" />
        <circle cx="177" cy="33" r="27" opacity=".58" />
        <circle cx="177" cy="33" r="39" opacity=".34" />
        <circle cx="177" cy="33" r="51" opacity=".2" />
        <path d="M145 57c12-13 19-3 26-8s12-13 25-13c11 0 15-6 28-16" opacity=".55" />
      </g>
      <circle cx="177" cy="33" r="2.6" fill="#c4fff9" />
      <circle cx="197" cy="15" r="2" fill="#78fbe8" />
    </>
  ),
  eclipse: (
    <>
      <ellipse cx="173" cy="34" rx="58" ry="14" transform="rotate(-19 173 34)" fill="none" stroke="#ff7887" strokeOpacity=".7" />
      <circle cx="174" cy="32" r="26" fill="none" stroke="#fa5169" strokeOpacity=".26" strokeWidth="5" />
      <circle cx="174" cy="32" r="24" fill="#230d20" stroke="#fa637c" strokeWidth="1.5" />
      <path d="M151 26a24 24 0 1 1 41 22" fill="none" stroke="#ffaaa4" strokeWidth="1.65" />
      <path d="M119 44c3 7 30 5 61-6 28-9 50-23 48-30" fill="none" stroke="#faa2ac" strokeOpacity=".72" />
      <circle cx="127" cy="48" r="2" fill="#ffc0b7" />
      <circle cx="211" cy="11" r="1.4" fill="#ffd2c9" />
      <circle cx="112" cy="18" r="1" fill="#ffc0b7" opacity=".7" />
    </>
  ),
};
