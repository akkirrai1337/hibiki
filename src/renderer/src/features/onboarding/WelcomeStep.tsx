// The first screen: the name, one line about the app, the interface language and the way in. The echo
// rings (EchoBackground) spread from behind the logo.
import { useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import { useTranslation } from "react-i18next";
import appIcon from "@/assets/app-icon.svg";
import { LOCALES, setLocale } from "@/lib/i18n";
import { LanguageSelect } from "./LanguageSelect";
import { PrimaryButton } from "./parts";
import { echoBeatDelay } from "./EchoBackground";
import { useSplashGone } from "./useSplashGone";

const EASE = [0.16, 1, 0.3, 1] as const;
const WORD = "hibiki";
// The opening, in seconds: the logo lands, sends out one bright wave, the name gathers letter by letter
// and leaves an echo of itself; the rest of the screen follows.
const LOGO_LANDS = 0.55;
const LETTERS_FROM = 0.45;
const LETTER_STEP = 0.055;
const WORD_ECHO_AT = LETTERS_FROM + WORD.length * LETTER_STEP + 0.15;
const REST_FROM = WORD_ECHO_AT - 0.2;
const LANGUAGES = LOCALES.map(({ code, nativeName }) => ({ value: code, label: nativeName, lang: code }));

/** `intro`: the app's very first screen, whose parts ease in; coming Back to it, it is simply there. */
/** `onSkipAll`: straight into the app, every later step left at its default. */
export function WelcomeStep({ intro, onNext, onSkipAll }: { intro: boolean; onNext: () => void; onSkipAll: () => void }) {
  const { t, i18n } = useTranslation();
  // Reduced motion keeps the arrival as a plain fade: no blur, no travel, no wave and no beat.
  const still = useReducedMotion() ?? false;
  const play = intro && !still;
  const [beatDelay] = useState(echoBeatDelay);
  // The opening waits for the boot splash to leave, or it would play unseen beneath it.
  const splashGone = useSplashGone();
  if (intro && !splashGone) return <div className="h-full" />;
  const rise = (delay: number) => ({
    initial: intro ? (still ? { opacity: 0 } : { opacity: 0, y: 14 }) : false,
    animate: { opacity: 1, y: 0 },
    transition: { duration: 0.6, delay: still ? 0 : delay, ease: EASE },
  } as const);

  return (
    <div className="h-full overflow-y-auto overflow-x-hidden">
      <div className="flex min-h-full flex-col items-center px-6 py-8 text-center mobile:px-4 mobile:pb-4">
        {/* The logo sits where the rings start: the middle on the desktop, the upper half on the phone. */}
        <div className="mt-auto flex flex-col items-center mobile:mt-0 mobile:min-h-32 mobile:flex-1 mobile:justify-center mobile:self-stretch">
          <div className="relative">
            {/* The strike: one bright wave out of the logo the moment it lands. */}
            {play && (
              <motion.span
                aria-hidden
                className="pointer-events-none absolute inset-0 rounded-[30%] border-2 border-accent"
                style={{ boxShadow: "0 0 24px rgb(var(--color-accent) / .5)" }}
                initial={{ opacity: 0, scale: 0.9 }}
                animate={{ opacity: [0, 0.9, 0], scale: [0.9, 1.15, 3.6] }}
                transition={{ duration: 1.3, delay: LOGO_LANDS - 0.1, times: [0, 0.12, 1], ease: EASE }}
              />
            )}
            {/* Then a beat on every new ring of the backdrop: the echo comes from here. */}
            <div className="echo-beat" style={{ animationDelay: beatDelay }}>
              <motion.img
                src={appIcon}
                alt=""
                initial={intro ? (still ? { opacity: 0 } : { opacity: 0, scale: 0.6, filter: "blur(14px)" }) : false}
                animate={{ opacity: 1, scale: 1, filter: "blur(0px)" }}
                transition={{ duration: 0.7, ease: EASE }}
                className="h-24 w-24 rounded-[22%] shadow-[0_20px_60px_rgb(var(--color-accent)/0.35)]"
              />
            </div>
          </div>
        </div>
        <div className="relative isolate mb-auto mt-8 flex w-full max-w-md flex-col items-center mobile:mb-0 mobile:mt-3">
          {/* A soft pool of the page colour behind the words: the rings fade under the text instead of cutting through it. */}
          <div aria-hidden className="pointer-events-none absolute -inset-x-24 -inset-y-12 -z-10" style={{ background: "radial-gradient(closest-side, rgb(var(--color-bg) / .92) 55%, rgb(var(--color-bg) / 0))" }} />
          <h1 aria-label={WORD} className="relative text-6xl font-bold leading-none tracking-[-.045em] text-text mobile:text-[48px]">
            {[...WORD].map((letter, i) => (
              <motion.span
                key={i}
                aria-hidden
                className="inline-block"
                initial={intro ? (still ? { opacity: 0 } : { opacity: 0, y: "0.3em", filter: "blur(10px)" }) : false}
                animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
                transition={{ duration: 0.65, delay: still ? 0 : LETTERS_FROM + i * LETTER_STEP, ease: EASE }}
              >
                {letter}
              </motion.span>
            ))}
            {/* The name's own echo: a copy in the accent that swells out of it once and fades. */}
            {play && (
              <motion.span
                aria-hidden
                className="pointer-events-none absolute inset-0 text-accent"
                initial={{ opacity: 0, scale: 1 }}
                animate={{ opacity: [0, 0.55, 0], scale: [1, 1.04, 1.22], filter: ["blur(0px)", "blur(1px)", "blur(8px)"] }}
                transition={{ duration: 1.1, delay: WORD_ECHO_AT, times: [0, 0.15, 1], ease: EASE }}
              >
                {WORD}
              </motion.span>
            )}
          </h1>
          <motion.p {...rise(REST_FROM)} className="mt-4 text-[15px] leading-relaxed text-text/75">{t("onboarding.welcome.lead")}</motion.p>
          {/* A list, not chips: it has to hold however many languages the app grows to. The icon in it names
              it, so no separate label sits off-centre above it. */}
          <motion.div {...rise(REST_FROM + 0.08)} className="mt-7 w-full max-w-[16rem]">
            <LanguageSelect
              label={t("onboarding.welcome.language")}
              options={LANGUAGES}
              value={LANGUAGES.find(({ value }) => value === i18n.language)?.value ?? LANGUAGES[0].value}
              onChange={setLocale}
            />
          </motion.div>
          <motion.div {...rise(REST_FROM + 0.16)} className="mt-7 flex w-full flex-col items-center gap-2">
            <PrimaryButton onClick={onNext} className="px-10">{t("onboarding.getStarted")}</PrimaryButton>
            <button type="button" onClick={onSkipAll} className="rounded-lg px-3 py-1.5 text-[13px] font-semibold text-muted transition-colors hover:text-text">
              {t("onboarding.welcome.later")}
            </button>
          </motion.div>
          <motion.p {...rise(REST_FROM + 0.24)} className="mt-4 max-w-sm text-balance text-xs leading-snug text-muted">{t("onboarding.welcome.note")}</motion.p>
        </div>
      </div>
    </div>
  );
}
