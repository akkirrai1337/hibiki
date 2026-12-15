import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/cn";

/**
 * "Nothing here yet" for the library tab's views (saved, history, downloads).
 *
 * On the phone the three are one place behind a switch, so the icon has to stay put from one to the
 * next. The saved view has its category chips above; a view without them passes `noChips` and
 * is moved down by that row's height (2.25rem of chip, 1rem of margin under it) - not with a margin,
 * which would collapse into the one under the switch.
 */
export function EmptyState({ icon: Icon, text, noChips }: { icon: LucideIcon; text: string; noChips?: boolean }) {
  return (
    <div className={cn("flex min-h-[calc(100vh-220px)] items-center justify-center mobile:min-h-[40vh]", noChips && "mobile:relative mobile:top-[3.25rem]")}>
      <div className="max-w-sm text-center">
        <div className="mx-auto mb-5 flex h-14 w-14 items-center justify-center rounded-2xl bg-text/[.06]">
          <Icon className="h-6 w-6 text-muted" strokeWidth={1.75} />
        </div>
        <p className="text-sm leading-6 text-muted">{text}</p>
      </div>
    </div>
  );
}
