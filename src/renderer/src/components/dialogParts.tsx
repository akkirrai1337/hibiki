// The pieces dialogs are built from: a title with an icon badge, and a card for the thing the dialog is
// about (the repository being removed, the source being signed in to) instead of naming it mid-sentence.
import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

const BADGE_TONE = {
  danger: "bg-rose-500/[.12] text-rose-500",
  accent: "bg-accent/[.14] text-accent",
  neutral: "bg-text/[.06] text-muted",
} as const;

export function DialogTitle({ icon: Icon, tone = "neutral", children }: { icon: LucideIcon; tone?: keyof typeof BADGE_TONE; children: ReactNode }) {
  return (
    <div className="flex items-center gap-3">
      <span className={cn("flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px]", BADGE_TONE[tone])}>
        <Icon className="h-[18px] w-[18px]" strokeWidth={2} />
      </span>
      <h2 className="min-w-0 text-base font-bold text-text">{children}</h2>
    </div>
  );
}

/** What the dialog acts on: an icon or a picture, a name, and one line about it. */
export function DialogObjectCard({ icon: Icon, imageUrl, title, subtitle, className }: { icon: LucideIcon; imageUrl?: string | null; title: string; subtitle?: string | null; className?: string }) {
  return (
    <div className={cn("flex items-center gap-3 rounded-xl bg-text/[.04] px-3 py-2.5", className)}>
      <span className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-text/[.06]">
        {imageUrl ? <img src={imageUrl} alt="" className="h-full w-full object-cover" /> : <Icon className="h-4 w-4 text-muted" strokeWidth={2} />}
      </span>
      <div className="min-w-0">
        <p className="truncate text-sm font-semibold text-text">{title}</p>
        {subtitle && <p className="truncate text-xs text-muted">{subtitle}</p>}
      </div>
    </div>
  );
}
