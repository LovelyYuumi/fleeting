import { useEffect, useId, useRef, useState } from "react";
import { ThemePicker } from "@/components/appearance/ThemePicker";
import { translate } from "@/i18n";
import { useModalDialog } from "@/lib/dialogDismiss";
import { formatAccelerator } from "@/lib/platform";
import type { AppSettings } from "@/types";

type AppearanceChange = Partial<Pick<AppSettings, "theme" | "themeMotion">>;

interface OnboardingDialogProps {
  open: boolean;
  settings: AppSettings;
  onAppearanceChange: (partial: AppearanceChange) => Promise<unknown>;
  onComplete: () => Promise<void>;
}

const leaveOpen = () => {};
const actionClass =
  "rounded-lg px-3 py-1.5 text-[13px] font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] aria-disabled:opacity-50";

export function OnboardingDialog({ open, ...props }: OnboardingDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const progressId = useId();
  useModalDialog(dialogRef, open, leaveOpen, false);

  return (
    <dialog
      ref={dialogRef}
      {...({ closedby: "none" } as Record<string, string>)}
      aria-labelledby={titleId}
      aria-describedby={progressId}
      onCancel={(event) => event.preventDefault()}
      onKeyDown={(event) => event.stopPropagation()}
      className="w-[540px] overflow-hidden"
    >
      {open && <OnboardingSteps {...props} titleId={titleId} progressId={progressId} />}
    </dialog>
  );
}

function OnboardingSteps({
  settings,
  onAppearanceChange,
  onComplete,
  titleId,
  progressId,
}: Omit<OnboardingDialogProps, "open"> & { titleId: string; progressId: string }) {
  const t = (key: string, vars?: Record<string, number>) => translate(settings.language, key, vars);
  const [step, setStep] = useState<1 | 2>(1);
  const [themeSaveFailed, setThemeSaveFailed] = useState(false);
  const [savingAppearance, setSavingAppearance] = useState(false);
  const [completing, setCompleting] = useState(false);
  const [completeFailed, setCompleteFailed] = useState(false);
  const appearanceSave = useRef<Promise<void>>(Promise.resolve());
  const headingRef = useRef<HTMLHeadingElement>(null);
  const actionsBlocked = savingAppearance || completing;

  useEffect(() => {
    // Wait until the dialog has entered the top layer, including on the first step.
    const frame = requestAnimationFrame(() => headingRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [step]);

  const changeAppearance = (partial: AppearanceChange) => {
    if (completing) return;
    setThemeSaveFailed(false);
    setSavingAppearance(true);
    // Persist choices in order; a late settings response must not undo a newer choice.
    const request = appearanceSave.current.then(async () => {
      try {
        await onAppearanceChange(partial);
      } catch {
        setThemeSaveFailed(true);
      }
    });
    appearanceSave.current = request;
    void request.then(() => {
      if (appearanceSave.current === request) setSavingAppearance(false);
    });
  };

  const goToStep = (next: 1 | 2) => {
    if (actionsBlocked) return;
    setCompleteFailed(false);
    setStep(next);
  };

  const complete = async () => {
    if (actionsBlocked) return;
    setCompleteFailed(false);
    setCompleting(true);
    try {
      await onComplete();
    } catch {
      setCompleteFailed(true);
      setCompleting(false);
    }
  };

  return (
    <div className="flex max-h-[min(82vh,calc(100vh-48px))] flex-col">
      <header className="border-b border-[var(--border-subtle)] px-5 py-4">
        <p id={progressId} className="text-[12px] text-[var(--text-secondary)]">
          {t("onboarding.step", { step, total: 2 })}
        </p>
        <h2 ref={headingRef} id={titleId} tabIndex={-1} className="mt-1 text-xl font-semibold outline-none">
          {t(step === 1 ? "onboarding.appearanceTitle" : "onboarding.tipsTitle")}
        </h2>
        {step === 1 && (
          <p className="mt-1 text-[13px] text-[var(--text-secondary)]">
            {t("onboarding.appearanceDescription")}
          </p>
        )}
      </header>

      <div key={step} className="fleeting-scroll min-h-0 flex-1 overflow-y-auto px-5 py-4 text-[13px]">
        {step === 1 ? (
          <>
            <fieldset disabled={completing} className="min-w-0">
              <ThemePicker
                theme={settings.theme}
                motion={settings.themeMotion}
                onChange={(theme) => changeAppearance({ theme })}
                onMotionChange={(themeMotion) => changeAppearance({ themeMotion })}
                t={t}
              />
            </fieldset>
            {themeSaveFailed && (
              <p role="alert" className="mt-2 text-[12px] text-[var(--danger)]">
                {t("settings.themeSaveFailed")}
              </p>
            )}
          </>
        ) : (
          <div className="space-y-4">
            <ShortcutTip
              title={t("quick.title")}
              description={t("onboarding.quickCaptureDescription")}
              shortcut={formatAccelerator(settings.quickCaptureShortcut)}
            />
            <ShortcutTip
              title={t("onboarding.searchTitle")}
              description={t("onboarding.searchDescription")}
              shortcut={formatAccelerator("CmdOrCtrl+K")}
            />
            <section className="border-t border-[var(--border-subtle)] pt-3">
              <h3 className="font-semibold">{t("onboarding.noteTitle")}</h3>
              <p className="mt-1 text-[var(--text-secondary)]">{t("onboarding.noteDescription")}</p>
              <pre className="mt-2 whitespace-pre-wrap break-words rounded-lg bg-[var(--bg-code)] px-3 py-2.5 text-[12px] leading-relaxed">
                <code>{t("onboarding.noteExample")}</code>
              </pre>
            </section>
          </div>
        )}
      </div>

      <footer className="border-t border-[var(--border-subtle)] px-5 py-3">
        {completeFailed && (
          <p role="alert" className="mb-2 text-[12px] text-[var(--danger)]">
            {t("onboarding.completeFailed")}
          </p>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            aria-disabled={actionsBlocked}
            onClick={() => void complete()}
            className={`${actionClass} text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]`}
          >
            {t("onboarding.skip")}
          </button>
          <div className="flex flex-wrap items-center gap-2">
            {step === 2 && (
              <button
                type="button"
                aria-disabled={actionsBlocked}
                onClick={() => goToStep(1)}
                className={`${actionClass} hover:bg-[var(--bg-hover)]`}
              >
                {t("onboarding.back")}
              </button>
            )}
            <button
              type="button"
              aria-disabled={actionsBlocked}
              onClick={() => (step === 1 ? goToStep(2) : void complete())}
              className={`${actionClass} bg-[var(--accent)] text-[var(--on-accent)] hover:bg-[var(--accent-hover)]`}
            >
              {t(step === 1 ? "onboarding.next" : "onboarding.finish")}
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}

function ShortcutTip({
  title,
  description,
  shortcut,
}: {
  title: string;
  description: string;
  shortcut: string;
}) {
  return (
    <section>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h3 className="font-semibold">{title}</h3>
        {shortcut && <kbd className="kbd-pill">{shortcut}</kbd>}
      </div>
      <p className="mt-1 text-[var(--text-secondary)]">{description}</p>
    </section>
  );
}
