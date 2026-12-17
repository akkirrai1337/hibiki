// The first screen: the name, one line about the app, the interface language and the way in. The echo
// rings (EchoBackground) spread from behind the logo.
import { motion } from "motion/react";
import { useTranslation } from "react-i18next";
import appIcon from "@/assets/app-icon.svg";
import { cn } from "@/lib/cn";
import { LOCALES, setLocale } from "@/lib/i18n";
import { PrimaryButton } from "./parts";

const EASE = [0.2, 0.8, 0.2, 1] as const;

/** `intro`: the app's very first screen, whose parts ease in; coming Back to it, it is simply there. */
export function WelcomeStep({ intro, onNext }: { intro: boolean; onNext: () => void }) {
  const { t, i18n } = useTranslation();
  const rise = (delay: number) => ({
    initial: intro ? { opacity: 0, y: 14 } : false,
    animate: { opacity: 1, y: 0 },
    transition: { duration: 0.5, delay, ease: EASE },
  } as const);

  return (
    <div className="flex h-full flex-col items-center justify-center px-8 text-center mobile:justify-end mobile:px-4 mobile:pb-3 mobile:text-left">
      {/* The logo sits where the rings start: the middle on the desktop, the upper half on the phone. */}
      <div className="flex flex-col items-center mobile:flex-1 mobile:justify-center mobile:self-stretch">
        <motion.img
          src={appIcon}
          alt=""
          initial={intro ? { opacity: 0, scale: 0.85 } : false}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 0.6, ease: EASE }}
          className="h-24 w-24 rounded-[22%] shadow-[0_20px_60px_rgb(var(--color-accent)/0.35)]"
        />
      </div>
      <div className="mt-8 flex w-full max-w-md flex-col items-center mobile:mt-0 mobile:max-w-none mobile:items-stretch">
        <motion.h1 {...rise(0.12)} className="text-6xl font-bold leading-none tracking-[-.045em] text-text mobile:text-[48px]">hibiki</motion.h1>
        <motion.p {...rise(0.2)} className="mt-4 text-[15px] leading-relaxed text-text/75">{t("onboarding.welcome.lead")}</motion.p>
        <motion.div {...rise(0.28)} className="mt-7 w-full">
          <p className="mb-2 text-[11px] font-bold uppercase tracking-[.14em] text-muted">{t("onboarding.welcome.language")}</p>
          <div role="radiogroup" aria-label={t("onboarding.welcome.language")} className="flex justify-center gap-1.5 mobile:justify-start">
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
                    "rounded-full px-3.5 py-1.5 text-[13px] font-semibold transition-colors",
                    active ? "bg-text text-bg" : "bg-text/[.07] text-muted hover:bg-text/[.12] hover:text-text",
                  )}
                >
                  {nativeName}
                </button>
              );
            })}
          </div>
        </motion.div>
        <motion.div {...rise(0.36)} className="mt-8 w-full">
          <PrimaryButton onClick={onNext} className="mx-auto px-10">{t("onboarding.getStarted")}</PrimaryButton>
        </motion.div>
        <motion.p {...rise(0.44)} className="mt-5 text-xs leading-snug text-muted">{t("onboarding.welcome.note")}</motion.p>
      </div>
    </div>
  );
}
