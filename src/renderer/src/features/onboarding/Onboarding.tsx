// The first launch: a welcome with the interface language, then theme and accent, sources and the list
// sites. Every step after the welcome can be passed by: the button says "Skip" until something is done
// on the step, then becomes the way on. One flow for the desktop and the phone; the phone keeps its
// back arrow up top and the button pinned under the thumb.
import { useRef, useState } from "react";
import { motion } from "motion/react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { ArrowLeft } from "lucide-react";
import { cn } from "@/lib/cn";
import { hibiki } from "@/lib/hibiki";
import { isMobile, useBackHandler } from "@/lib/mobile";
import { EchoBackground } from "./EchoBackground";
import { WelcomeStep } from "./WelcomeStep";
import { ThemeStep } from "./ThemeStep";
import { SourcesStep } from "./SourcesStep";
import { TrackersStep, useAnyTrackerSignedIn } from "./TrackersStep";
import { PrimaryButton } from "./parts";

type Step = "welcome" | "theme" | "sources" | "trackers";
const STEPS: Step[] = ["welcome", "theme", "sources", "trackers"];
const EASE = [0.2, 0.8, 0.2, 1] as const;

export function Onboarding({ onComplete }: { onComplete: () => void }) {
  const { t } = useTranslation();
  const [step, setStep] = useState<Step>("welcome");
  const [dir, setDir] = useState(1);
  const index = STEPS.indexOf(step);
  // The very first screen eases its parts in; every later arrival only slides.
  const entered = useRef(false);
  function goTo(next: Step) {
    entered.current = true;
    setDir(STEPS.indexOf(next) > index ? 1 : -1);
    setStep(next);
  }
  const back = () => goTo(STEPS[index - 1]);
  useBackHandler(step !== "welcome", back);

  const sources = useQuery({ queryKey: ["sources"], queryFn: () => hibiki.sources.list() });
  const hasSource = (sources.data?.length ?? 0) > 0;
  const trackerSignedIn = useAnyTrackerSignedIn();

  const primary = step === "theme"
    ? { label: t("onboarding.next"), quiet: false, onClick: () => goTo("sources") }
    : step === "sources"
      ? { label: hasSource ? t("onboarding.next") : t("onboarding.skip"), quiet: !hasSource, onClick: () => goTo("trackers") }
      : { label: trackerSignedIn ? t("onboarding.done") : t("onboarding.skip"), quiet: !trackerSignedIn, onClick: onComplete };

  return (
    <div className="relative h-full overflow-hidden">
      <EchoBackground
        focus={step === "welcome" ? { x: "50%", y: isMobile ? "34%" : "30%" } : { x: "50%", y: "-12%" }}
        strength={step === "welcome" ? 1 : 0.85}
      />
      {/* As the app's own page transitions: only the step arriving moves, the one left is gone at once -
          two screens of text sliding over each other read as a smear. */}
      <motion.div
        key={step}
        initial={entered.current ? { opacity: 0, x: dir * 28 } : false}
        animate={{ opacity: 1, x: 0 }}
        transition={{ duration: 0.26, ease: EASE }}
        className="absolute inset-0"
      >
        {step === "welcome" ? (
          <WelcomeStep intro={!entered.current} onNext={() => goTo("theme")} onSkipAll={onComplete} />
        ) : (
          <div className="flex h-full flex-col">
            {isMobile && (
              <div className="flex shrink-0 items-center justify-between px-4 pt-2">
                <button
                  type="button"
                  aria-label={t("onboarding.back")}
                  onClick={back}
                  className="-ml-2 flex h-10 w-10 items-center justify-center rounded-full text-text active:bg-text/[.08]"
                >
                  <ArrowLeft className="h-[22px] w-[22px]" strokeWidth={2.25} />
                </button>
                <Progress index={index - 1} total={STEPS.length - 1} />
              </div>
            )}
            <div className="min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable_both-edges] mobile:[scrollbar-gutter:auto]">
              <div className={cn(
                "mx-auto w-full px-4 py-8 sm:px-8",
                step === "sources" ? "max-w-5xl sm:pt-10" : "flex min-h-full max-w-4xl flex-col justify-center mobile:pb-8 mobile:pt-4",
              )}>
                {step === "theme" && <ThemeStep />}
                {step === "sources" && <SourcesStep />}
                {step === "trackers" && <TrackersStep />}
              </div>
            </div>
            {isMobile ? (
              <div className="shrink-0 border-t border-border bg-surface/80 px-3 py-2 backdrop-blur-md">
                <PrimaryButton quiet={primary.quiet} onClick={primary.onClick}>{primary.label}</PrimaryButton>
              </div>
            ) : (
              <div className="grid min-h-16 shrink-0 grid-cols-[1fr_auto_1fr] items-center gap-3 border-t border-border bg-surface/70 px-4 py-3 backdrop-blur-md sm:px-8">
                <button type="button" onClick={back} className="flex items-center gap-2 justify-self-start rounded-lg px-3 py-2 text-sm font-semibold text-muted transition-colors hover:bg-text/[.06] hover:text-text">
                  <ArrowLeft aria-hidden className="h-4 w-4" />
                  {t("onboarding.back")}
                </button>
                <Progress index={index - 1} total={STEPS.length - 1} />
                <PrimaryButton quiet={primary.quiet} onClick={primary.onClick} className="justify-self-end sm:min-w-[8.5rem]">{primary.label}</PrimaryButton>
              </div>
            )}
          </div>
        )}
      </motion.div>
    </div>
  );
}

/** Where the person is: the dots, and in words which step of how many. */
function Progress({ index, total }: { index: number; total: number }) {
  const { t } = useTranslation();
  return (
    <div className="flex items-center gap-2.5">
      <span className="text-xs font-semibold tabular-nums text-muted">{t("onboarding.step", { current: index + 1, total })}</span>
      <div className="flex items-center gap-1.5" aria-hidden>
        {Array.from({ length: total }, (_, i) => (
          <span key={i} className={cn("h-1.5 rounded-full transition-all duration-300", i === index ? "w-6 bg-accent" : i < index ? "w-1.5 bg-accent/50" : "w-1.5 bg-text/[.15]")} />
        ))}
      </div>
    </div>
  );
}
