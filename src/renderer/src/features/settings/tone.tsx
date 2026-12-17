// Each settings category has a colour of its own: its icon in the rail and the phone's list, its
// header and every row's icon inside it are drawn in that colour, so a page reads as one place.
import { createContext, useContext } from "react";
import { cn } from "@/lib/cn";
import type { SettingsCategoryId } from "./categories";

// Full class names (Tailwind only sees whole strings): a faint fill and the icon in the hue, a
// darker shade on the light theme so the icon keeps its contrast.
const TONES: Record<SettingsCategoryId, string> = {
  appearance: "bg-pink-500/15 text-pink-600 dark:text-pink-400",
  language: "bg-sky-500/15 text-sky-600 dark:text-sky-400",
  home: "bg-orange-500/15 text-orange-600 dark:text-orange-400",
  player: "bg-red-500/15 text-red-600 dark:text-red-400",
  network: "bg-blue-500/15 text-blue-600 dark:text-blue-400",
  tracking: "bg-teal-500/15 text-teal-600 dark:text-teal-400",
  general: "bg-zinc-500/15 text-zinc-600 dark:text-zinc-300",
  data: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
  diagnostics: "bg-amber-500/15 text-amber-600 dark:text-amber-400",
  about: "bg-violet-500/15 text-violet-600 dark:text-violet-400",
};

const NEUTRAL = "bg-text/6 text-muted";

export function categoryTone(id: SettingsCategoryId): string {
  return TONES[id];
}

const ToneContext = createContext<string>(NEUTRAL);

/** Gives the rows inside it their category's colour. */
export function SettingsToneProvider({ category, children }: { category: SettingsCategoryId; children: React.ReactNode }) {
  return <ToneContext.Provider value={TONES[category]}>{children}</ToneContext.Provider>;
}

const SIZES = {
  sm: "h-8 w-8 rounded-lg",
  md: "h-9 w-9 rounded-[10px]",
  lg: "h-11 w-11 rounded-xl",
} as const;

/** An icon on a rounded tile in the current category's colour (or the one given). */
export function IconTile({ children, size = "sm", tone, className }: { children: React.ReactNode; size?: keyof typeof SIZES; tone?: string; className?: string }) {
  const current = useContext(ToneContext);
  return <span className={cn("flex shrink-0 items-center justify-center", SIZES[size], tone ?? current, className)}>{children}</span>;
}
