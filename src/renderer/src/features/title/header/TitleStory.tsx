import { useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown } from "lucide-react";
import { GenreChip } from "@/components/GenreChip";
import { cn } from "@/lib/cn";
import { isMobile } from "@/lib/mobile";
import type { AnimeTitle } from "@shared/types";

/** How many genres show before "+N": what fits about one line beside the facts above them. */
const GENRES_SHOWN = isMobile ? 3 : 5;

/** A genre's chip: quiet beside the buttons below, but no longer taken for one more line of facts. */
const CHIP = "inline-flex h-7 items-center rounded-full border px-3 text-xs font-semibold transition-colors mobile:h-8";

/** The genres as chips, each opening the catalog filtered by it; a long tail waits behind "+N" and folds back. */
export function TitleGenres({ genres, sourceId, className }: { genres: string[]; sourceId: string; className?: string }) {
  const { t } = useTranslation();
  const [all, setAll] = useState(false);
  if (genres.length === 0) return null;
  // A tail of one would take as much room as its own "+1".
  const folds = genres.length > GENRES_SHOWN + 1;
  const shown = all || !folds ? genres : genres.slice(0, GENRES_SHOWN);
  const rest = genres.length - shown.length;
  return <div className={cn("flex flex-wrap items-center gap-1.5", className)}>
    {shown.map((genre) => <GenreChip key={genre} genre={genre} sourceId={sourceId} className={cn(CHIP, "border-text/10 bg-text/[.07] text-text/80 [button&]:hover:border-text/20 [button&]:hover:bg-text/[.14] [button&]:hover:text-text")} />)}
    {folds && <button type="button" aria-expanded={all} onClick={() => setAll(!all)} aria-label={all ? undefined : t("detail.relatedShowMore", { count: rest })} className={cn(CHIP, "border-transparent text-text/60 hover:bg-text/[.07] hover:text-text")}>{all ? t("detail.relatedShowLess") : `+${rest}`}</button>}
  </div>;
}

/**
 * The description: its first lines, and all of it in place once asked for. The button is there only
 * when something is actually cut off; on the phone a tap on the text does the same.
 */
export function TitleDescription({ text, className }: { text: AnimeTitle["description"]; className?: string }) {
  const { t } = useTranslation();
  const ref = useRef<HTMLParagraphElement>(null);
  const [open, setOpen] = useState(false);
  const [cut, setCut] = useState(false);
  useLayoutEffect(() => {
    const element = ref.current;
    // Open, nothing is cut: what was found while it was closed stands.
    if (!element || open) return;
    const measure = () => setCut(element.scrollHeight > element.clientHeight + 2);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [text, open]);
  if (!text) return null;
  const toggle = () => setOpen((value) => !value);
  return <div className={cn("max-w-148", className)}>
    <p ref={ref} onClick={isMobile && cut ? toggle : undefined} className={cn("select-text whitespace-pre-line text-sm leading-6 text-text/75 mobile:text-[13.5px] mobile:leading-[1.55]", !open && "line-clamp-3 mobile:line-clamp-2")}>{text}</p>
    {cut && <button type="button" data-story="" aria-expanded={open} onClick={toggle} className="-ml-1 mt-0.5 inline-flex items-center gap-1 rounded-sm px-1 py-1 text-[13px] font-semibold text-text/90 transition-colors hover:text-text mobile:min-h-9">
      {open ? t("detail.relatedShowLess") : t("detail.readMore")}
      <ChevronDown className={cn("h-3.5 w-3.5 transition-transform duration-200", open && "rotate-180")} strokeWidth={2.5} />
    </button>}
  </div>;
}
