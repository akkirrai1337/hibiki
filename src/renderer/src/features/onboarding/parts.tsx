// Pieces every onboarding step shares: its heading and the one primary button.
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

export function StepHeading({ title, description }: { title: string; description: ReactNode }) {
  return (
    <header className="text-center">
      <h1 className="text-3xl font-bold leading-[1.08] tracking-[-.04em] text-text sm:text-4xl sm:leading-10">{title}</h1>
      <p className="mx-auto mt-3 max-w-xl text-pretty text-sm leading-relaxed text-muted sm:text-base sm:leading-6">{description}</p>
    </header>
  );
}

/**
 * The step's way on. `quiet`: nothing done on the step yet, so it only steps aside ("Skip") - not a
 * locked door, but not the bright way in either; doing the step turns it into that.
 */
export function PrimaryButton({ children, quiet = false, onClick, className }: { children: ReactNode; quiet?: boolean; onClick: () => void; className?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "flex h-11 items-center justify-center rounded-xl px-6 text-sm font-bold transition-[background-color,color,opacity,transform] duration-300 hover:opacity-90 active:scale-[0.98]",
        "mobile:h-13 mobile:w-full mobile:rounded-full mobile:text-[15px] mobile:shadow-[0_10px_30px_rgba(0,0,0,0.5)]",
        quiet ? "border border-border bg-app-popover text-muted" : "bg-accent-solid text-accent-solid-fg",
        className,
      )}
    >
      {children}
    </button>
  );
}
