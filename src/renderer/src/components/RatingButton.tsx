import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { AnimatePresence, motion } from "motion/react";
import { ScoreStar } from "./score/ScoreStar";
import { Star } from "lucide-react";
import type { RatingSyncResult, SourceInfo } from "@shared/types";
import { hibiki } from "@/lib/hibiki";
import { useSignInPrompt } from "@/components/SignInPrompt";
import { BottomSheet } from "@/components/BottomSheet";
import { cn } from "@/lib/cn";
import { isMobile } from "@/lib/mobile";

// Most sources score out of ten, so that is the fallback - but only that, not an assumption every
// source is held to regardless of what its own site actually uses. A source says otherwise via its
// ACCOUNT setting row's `ratingScale` (see SourceSetting in shared/types.ts).
const DEFAULT_MAX_RATING = 10;

/**
 * The user's own score for a title, next to the library button.
 *
 * Kept apart from the library on purpose, down to its own table: rating something is not a reason
 * to file it under a status, and dropping it from a list is not a reason to forget the score. It is
 * pushed to the source's account when that source syncs libraries and the title's place in them is
 * known - main decides that, since only it can see both sides (see ipc/library.ts).
 *
 * Shown only where a score has somewhere to go. A rating rides on the same syncLibraryEntry call a
 * library does, so LIBRARY_SYNC is what says a source can carry one; without it the button offered
 * a number that would never leave this machine, which is not what pressing a star looks like it
 * means. A source that gains the capability gets the button with no change here.
 */
export function RatingButton({ source, animeId }: { source: SourceInfo; animeId: string }) {
  const { t } = useTranslation();
  const sourceId = source.id;
  const queryClient = useQueryClient();
  const promptSignIn = useSignInPrompt();
  const [open, setOpen] = useState(false);
  const [hovered, setHovered] = useState<number | null>(null);

  // A score exists to be synced with the source's account, so without one there is nothing to rate
  // for: the press asks for the account instead (same rule as comments, see CommentsSection). A
  // source with no account of its own has nobody to sign in as, and is never blocked.
  const account = useQuery({
    queryKey: ["sourceAccount", sourceId],
    queryFn: () => hibiki.sources.account.get(sourceId),
    enabled: source.capabilities.includes("ACCOUNT"),
  });
  const canOpenRating = account.data !== null;

  const rating = useQuery({
    queryKey: ["rating", sourceId, animeId],
    queryFn: () => hibiki.ratings.get(sourceId, animeId),
  });

  // What became of the last score sent - a rating always lands locally, and whether it reached the
  // account is the part worth saying out loud.
  const [sync, setSync] = useState<RatingSyncResult | null>(null);

  const save = useMutation({
    mutationFn: (value: number | null) => hibiki.ratings.set(sourceId, animeId, value),
    // Written before the source is told, and shown before either finishes: the score is this app's
    // own record, and a slow or signed-out account is no reason to make someone wait to see it.
    onMutate: (value) => {
      queryClient.setQueryData(["rating", sourceId, animeId], value);
      setOpen(false);
      setHovered(null);
    },
    onSuccess: (result, value) => setSync(value == null ? null : result),
    onSettled: () => Promise.all([
      queryClient.invalidateQueries({ queryKey: ["rating", sourceId, animeId] }),
      queryClient.invalidateQueries({ queryKey: ["ratings", "all"] }),
    ]),
  });

  // After the hooks, not before: the rules of hooks do not care that this component is about to
  // render nothing.
  if (!source.capabilities.includes("LIBRARY_SYNC")) return null;

  const accountSetting = source.settings.find((setting) => setting.type === "ACCOUNT");
  const maxRating = accountSetting?.ratingScale && accountSetting.ratingScale > 0 ? accountSetting.ratingScale : DEFAULT_MAX_RATING;

  const current = rating.data ?? null;
  // What the panel is currently talking about: the star under the pointer, or the saved score.
  const shown = hovered ?? current;

  const panel = (
    <>
      {/* The number being considered, said out loud. Ten bare buttons gave no answer to
          "what does a 7 mean here", and the row below reads as a scale only once something
          names its ends. */}
      <div className="mb-2 flex items-baseline gap-2 px-1">
        <span className={cn("text-2xl font-bold leading-none tabular-nums", shown == null ? "text-muted/50" : toneText(shown))}>
          {shown ?? "–"}
        </span>
        <span className="text-xs font-semibold text-muted">
          {shown == null ? t("detail.rating.pick") : t(`detail.rating.labels.${shown}`)}
        </span>
      </div>

      <div className="flex gap-0.5">
        {Array.from({ length: maxRating }, (_, index) => index + 1).map((value) => {
          // Filled up to whatever is being considered - the hovered value while a pointer is
          // in the row, the saved one otherwise. A rating scale that only lights the single
          // number under the cursor reads as ten separate choices rather than one scale.
          const filled = shown != null && value <= shown;
          return (
            <button
              key={value}
              onMouseEnter={() => setHovered(value)}
              onFocus={() => setHovered(value)}
              onClick={() => save.mutate(value)}
              aria-label={String(value)}
              className="group/star flex h-9 w-7 mobile:h-12 mobile:w-auto mobile:flex-1 mobile:items-center mobile:pb-0 items-end justify-center rounded-md pb-1 transition-colors hover:bg-text/6"
            >
              <ScoreStar filled={filled} tone={shown != null ? toneText(shown) : ""} />
            </button>
          );
        })}
      </div>

      <div className="mt-2 flex items-center justify-between gap-4 border-t border-border pt-2">
        {/* The signed-out case is the one with something to do about it, so it is the one
            that is pressable: the same note as before, leading to the source's sign-in.
            "unsupported" and "failed" are not the viewer's to fix, and stay plain text. */}
        {current != null && sync && !sync.synced && sync.reason === "signed-out" ? (
          <button
            onClick={() => promptSignIn(source)}
            className="rounded-lg px-1 py-0.5 text-left text-[11px] font-semibold text-accent-text transition-colors hover:bg-text/6"
          >
            {t("detail.rating.localOnly.signed-out")}
          </button>
        ) : current != null && sync?.reason === "failed" ? (
          <button onClick={() => save.mutate(current)} className="rounded-lg px-1 py-0.5 text-left text-[11px] font-semibold text-accent-text hover:bg-text/6">
            {t("detail.rating.localOnly.failed")} {t("common.retry")}
          </button>
        ) : (
          <span className="px-1 text-[11px] text-muted">
            {current == null
              ? t("detail.rating.notRated")
              : sync && !sync.synced
                ? t(`detail.rating.localOnly.${sync.reason ?? "failed"}`)
                : t("detail.rating.yours", { rating: current })}
          </span>
        )}
        {current != null && (
          <button
            onClick={() => save.mutate(null)}
            className="rounded-lg px-2 py-1 text-[11px] font-semibold text-muted transition-colors hover:bg-rose-500/10 hover:text-rose-400"
          >
            {t("detail.rating.clearLocal")}
          </button>
        )}
      </div>
    </>
  );

  return (
    <div className="relative">
      <button
        onClick={() => (canOpenRating ? setOpen((value) => !value) : promptSignIn(source))}
        className={cn(
          "inline-flex h-12 items-center gap-2 rounded-full border px-5 text-sm font-semibold backdrop-blur-md transition-colors",
          // Phone: a chip that sits in the line of scores, not a button of its own.
          "mobile:h-9 mobile:gap-1.5 mobile:px-3 mobile:text-[13px]",
          current != null
            ? "border-amber-400/40 bg-amber-400/15 text-amber-500 dark:text-amber-300"
            : "border-text/15 bg-text/[.07] text-text/85 hover:bg-text/[.14] hover:text-text",
        )}
        aria-label={t("detail.rating.rate")}
      >
        <Star className={cn("h-[18px] w-[18px] mobile:h-4 mobile:w-4", current != null && "fill-current")} strokeWidth={2} />
        {current != null ? current : t("detail.rating.rate")}
      </button>
      {/* Phone: a sheet, as its other choices - the row of stars is wider than what is left beside the chip. */}
      {isMobile ? <BottomSheet open={open} onClose={() => setOpen(false)} title={t("detail.rating.rate")}><div className="px-3 pt-2">{panel}</div></BottomSheet> : <AnimatePresence>
        {open && (
          <>
            <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
            <motion.div
              initial={{ opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.15 }}
              className="absolute left-0 top-[54px] z-50 w-max rounded-2xl border border-border bg-surface p-3 shadow-2xl"
              onMouseLeave={() => setHovered(null)}
            >
              {panel}
            </motion.div>
          </>
        )}
      </AnimatePresence>}
    </div>
  );
}

/** A score's own colour: the same three-band reading every ratings site uses, so the row says
 * roughly what it thinks before the label is read. */
function toneText(value: number): string {
  if (value <= 3) return "text-rose-400";
  if (value <= 6) return "text-amber-400";
  return "text-emerald-400";
}

/** The scores a source reports for a title - its own, and whichever other sites it republishes.
 * Read-only: they are the crowd's answer, not this viewer's, which is what the button above is. */
export function SourceRatings({ ratings }: { ratings: { source: string; value: number; votes?: number | null }[] }) {
  const { t } = useTranslation();
  if (ratings.length === 0) return null;
  return (
    <>
      {ratings.slice(0, 3).map((rating) => (
        <span key={rating.source} className="flex items-center gap-1" title={rating.votes ? t("detail.rating.votes", { count: rating.votes }) : undefined}>
          <Star className="h-3 w-3 fill-current text-amber-400" strokeWidth={0} />
          <span className="font-semibold text-text/80">{formatRating(rating.value)}</span>
          <span>{rating.source}</span>
        </span>
      ))}
    </>
  );
}

function formatRating(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(2).replace(/0$/, "");
}
