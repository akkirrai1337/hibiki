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
        focus={step === "welcome" ? { x: "50%", y: isMobile ? "34%" : "30%" } : { x: "100%", y: "0%" }}
        strength={step === "welcome" ? 1 : 0.7}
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
          <WelcomeStep intro={!entered.current} onNext={() => goTo("theme")} />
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
            {/* Room at the bottom on the phone so the end of the list scrolls clear of the pinned button. */}
            <div className="min-h-0 flex-1 overflow-y-auto mobile:pb-[calc(3.25rem+1.5rem)]">
              <div className="mx-auto w-full max-w-4xl px-10 pb-10 pt-12 mobile:px-4 mobile:pt-3">
                {step === "theme" && <ThemeStep />}
                {step === "sources" && <SourcesStep />}
                {step === "trackers" && <TrackersStep />}
              </div>
            </div>
            {isMobile ? (
              <div className="absolute inset-x-3 bottom-3">
                <PrimaryButton quiet={primary.quiet} onClick={primary.onClick}>{primary.label}</PrimaryButton>
              </div>
            ) : (
              <div className="flex h-20 shrink-0 items-center justify-between border-t border-border bg-app-bg/70 px-10 backdrop-blur-md">
                <button type="button" onClick={back} className="rounded-lg px-3 py-2 text-sm font-semibold text-muted transition-colors hover:bg-text/[.06] hover:text-text">
                  {t("onboarding.back")}
                </button>
                <Progress index={index - 1} total={STEPS.length - 1} />
                <PrimaryButton quiet={primary.quiet} onClick={primary.onClick} className="min-w-[8.5rem]">{primary.label}</PrimaryButton>
              </div>
            )}
          </div>
        )}
      </motion.div>
    </div>
  );
}

function Progress({ index, total }: { index: number; total: number }) {
  return (
    <div className="flex items-center gap-1.5" aria-hidden>
      {Array.from({ length: total }, (_, i) => (
        <span key={i} className={cn("h-1.5 rounded-full transition-all duration-300", i === index ? "w-6 bg-accent" : i < index ? "w-1.5 bg-accent/50" : "w-1.5 bg-text/[.15]")} />
      ))}
    </div>
  );
}
