import { useTranslation } from "react-i18next";
import { Sparkles } from "lucide-react";
import { useRecommendationReason } from "@/lib/recommendations";
import { cn } from "@/lib/cn";

/**
 * Why this title was in the home screen's recommendations - one quiet line under the genres, in the
 * same small muted type as the facts above, so it explains without competing with the title or the
 * Watch button. Nothing at all for a title reached any other way.
 */
export function RecommendationNote({ sourceId, animeId, className }: { sourceId: string; animeId: string; className?: string }) {
  const { t } = useTranslation();
  const reason = useRecommendationReason(sourceId, animeId);
  if (!reason) return null;
  const name = (title: string) => <span className="text-text/75">«{title}»</span>;
  let text: React.ReactNode;
  if (reason.kind === "continues") text = <>{t("detail.recommended.continuesBefore")}{name(reason.of)}{t("detail.recommended.continuesAfter")}</>;
  else if (reason.kind === "similar") {
    text = <>{t("detail.recommended.similarBefore")}{name(reason.to[0])}{reason.to.length > 1 ? t("detail.recommended.similarMore", { count: reason.to.length - 1 }) : ""}{t("detail.recommended.similarAfter")}</>;
  } else if (reason.genres.length > 0) text = t("detail.recommended.genres", { genres: reason.genres.join(", ") });
  else text = t("detail.recommended.taste");
  return <p className={cn("flex items-start gap-1.5 text-xs leading-relaxed text-muted", className)}>
    <Sparkles className="mt-[3px] h-3 w-3 shrink-0 opacity-70" strokeWidth={2} />
    <span className="min-w-0">{text}</span>
  </p>;
}
