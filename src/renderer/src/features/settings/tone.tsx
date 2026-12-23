// Each settings category has a colour of its own, used where you choose a category (the desktop
// rail, the phone's list, search results) so a section is found by its colour at a glance. Inside a
// category the rows' icon tiles stay neutral: there colour belongs to the accent, which marks what
// can be changed and what is picked.
import { cn } from "@/lib/cn";
import type { SettingsCategoryId } from "./categories";

// Full class names (Tailwind only sees whole strings): a faint fill and the icon in the hue, a
// darker shade on the light theme so the icon keeps its contrast.
const TONES: Record<SettingsCategoryId | "sources" | "profile", string> = {
  profile: "bg-violet-500/15 text-violet-600 dark:text-violet-400",
  sources: "bg-indigo-500/15 text-indigo-600 dark:text-indigo-400",
  appearance: "bg-pink-500/15 text-pink-600 dark:text-pink-400",
  desktop: "bg-cyan-500/15 text-cyan-600 dark:text-cyan-400",
  navbar: "bg-pink-500/15 text-pink-600 dark:text-pink-400",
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

export function categoryTone(id: SettingsCategoryId | "sources" | "profile"): string {
  return TONES[id];
}

const SIZES = {
  sm: "h-8 w-8 rounded-lg",
  md: "h-9 w-9 rounded-[10px]",
  lg: "h-11 w-11 rounded-xl",
} as const;

/** An icon on a rounded tile: neutral, or in the colour given (a category's, see categoryTone). */
export function IconTile({ children, size = "sm", tone = NEUTRAL, className }: { children: React.ReactNode; size?: keyof typeof SIZES; tone?: string; className?: string }) {
  return <span className={cn("flex shrink-0 items-center justify-center", SIZES[size], tone, className)}>{children}</span>;
}
