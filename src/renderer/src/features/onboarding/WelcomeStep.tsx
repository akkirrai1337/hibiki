// The first screen: the name, one line about the app, the interface language and the way in. The echo
// rings (EchoBackground) spread from behind the logo.
import { motion } from "motion/react";
import { useTranslation } from "react-i18next";
import appIcon from "@/assets/app-icon.svg";
import { LOCALES, setLocale } from "@/lib/i18n";
import { Check } from "lucide-react";
import { cn } from "@/lib/cn";
import { PrimaryButton } from "./parts";

const EASE = [0.2, 0.8, 0.2, 1] as const;

/** `intro`: the app's very first screen, whose parts ease in; coming Back to it, it is simply there. */
/** `onSkipAll`: straight into the app, every later step left at its default. */
export function WelcomeStep({ intro, onNext, onSkipAll }: { intro: boolean; onNext: () => void; onSkipAll: () => void }) {
  const { t, i18n } = useTranslation();
  const rise = (delay: number) => ({
    initial: intro ? { opacity: 0, y: 14 } : false,
    animate: { opacity: 1, y: 0 },
    transition: { duration: 0.5, delay, ease: EASE },
  } as const);

  return (
    <div className="h-full overflow-y-auto overflow-x-hidden">
      <div className="flex min-h-full flex-col items-center px-6 py-8 text-center mobile:px-4 mobile:pb-4">
        {/* The logo sits where the rings start: the middle on the desktop, the upper half on the phone. */}
        <div className="mt-auto flex flex-col items-center mobile:mt-0 mobile:min-h-32 mobile:flex-1 mobile:justify-center mobile:self-stretch">
          <motion.img
            src={appIcon}
            alt=""
            initial={intro ? { opacity: 0, scale: 0.85 } : false}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.6, ease: EASE }}
            className="h-24 w-24 rounded-[22%] shadow-[0_20px_60px_rgb(var(--color-accent)/0.35)]"
          />
        </div>
        <div className="relative isolate mb-auto mt-8 flex w-full max-w-md flex-col items-center mobile:mb-0 mobile:mt-3">
          {/* A soft pool of the page colour behind the words: the rings fade under the text instead of cutting through it. */}
          <div aria-hidden className="pointer-events-none absolute -inset-x-24 -inset-y-12 -z-10" style={{ background: "radial-gradient(closest-side, rgb(var(--color-bg) / .92) 55%, rgb(var(--color-bg) / 0))" }} />
          <motion.h1 {...rise(0.12)} className="text-6xl font-bold leading-none tracking-[-.045em] text-text mobile:text-[48px]">hibiki</motion.h1>
          <motion.p {...rise(0.2)} className="mt-4 text-[15px] leading-relaxed text-text/75">{t("onboarding.welcome.lead")}</motion.p>
          {/* Three languages fit as chips: all of them seen at once, one tap away. */}
          <motion.div {...rise(0.28)} role="radiogroup" aria-label={t("onboarding.welcome.language")} className="mt-7 flex flex-wrap justify-center gap-1.5">
            {LOCALES.map(({ code, nativeName }) => {
              const active = i18n.language === code;
              return (
                <button
                  key={code}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  lang={code}
                  onClick={() => setLocale(code)}
                  className={cn(
                    "flex h-9 items-center gap-1.5 rounded-full px-3.5 text-[13px] font-semibold transition-colors",
                    active ? "bg-text text-bg" : "bg-text/[.07] text-muted hover:bg-text/[.12] hover:text-text",
                  )}
                >
                  {active && <Check aria-hidden className="h-3.5 w-3.5" strokeWidth={2.75} />}
                  {nativeName}
                </button>
              );
            })}
          </motion.div>
          <motion.div {...rise(0.36)} className="mt-7 flex w-full flex-col items-center gap-2">
            <PrimaryButton onClick={onNext} className="px-10">{t("onboarding.getStarted")}</PrimaryButton>
            <button type="button" onClick={onSkipAll} className="rounded-lg px-3 py-1.5 text-[13px] font-semibold text-muted transition-colors hover:text-text">
              {t("onboarding.welcome.later")}
            </button>
          </motion.div>
          <motion.p {...rise(0.44)} className="mt-4 max-w-sm text-balance text-xs leading-snug text-muted">{t("onboarding.welcome.note")}</motion.p>
        </div>
      </div>
    </div>
  );
}
