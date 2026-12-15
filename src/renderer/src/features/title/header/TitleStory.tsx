import { useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown } from "lucide-react";
import { GenreChip } from "@/components/GenreChip";
import { cn } from "@/lib/cn";
import { isMobile } from "@/lib/mobile";
import type { AnimeTitle } from "@shared/types";

/** How many genres show before "+N": what fits about one line beside the facts above them. */
const GENRES_SHOWN = isMobile ? 4 : 6;

/** The genres as one quiet line of links, each to the catalog filtered by it; a long tail waits behind "+N". */
export function TitleGenres({ genres, sourceId, className }: { genres: string[]; sourceId: string; className?: string }) {
  const { t } = useTranslation();
  const [all, setAll] = useState(false);
  if (genres.length === 0) return null;
  // A tail of one would take as much room as its own "+1".
  const shown = all || genres.length <= GENRES_SHOWN + 1 ? genres : genres.slice(0, GENRES_SHOWN);
  const rest = genres.length - shown.length;
  return <div className={cn("flex flex-wrap items-center gap-x-3 text-[13px] font-medium leading-5 text-text/70", className)}>
    {shown.map((genre) => <GenreChip key={genre} genre={genre} sourceId={sourceId} className="underline-offset-4 hover:text-text hover:underline mobile:py-1.5" />)}
    {rest > 0 && <button type="button" onClick={() => setAll(true)} aria-label={t("detail.relatedShowMore", { count: rest })} className="rounded-full bg-text/[.08] px-2 text-xs font-semibold leading-5 text-text/80 transition-colors hover:bg-text/[.14] hover:text-text mobile:leading-6">+{rest}</button>}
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
  return <div className={cn("max-w-[37rem]", className)}>
    <p ref={ref} onClick={isMobile && cut ? toggle : undefined} className={cn("select-text whitespace-pre-line text-sm leading-6 text-text/75 mobile:text-[13.5px] mobile:leading-[1.55]", !open && "line-clamp-3 mobile:line-clamp-2")}>{text}</p>
    {cut && <button type="button" data-story="" aria-expanded={open} onClick={toggle} className="-ml-1 mt-0.5 inline-flex items-center gap-1 rounded px-1 py-1 text-[13px] font-semibold text-text/90 transition-colors hover:text-text mobile:min-h-9">
      {open ? t("detail.relatedShowLess") : t("detail.readMore")}
      <ChevronDown className={cn("h-3.5 w-3.5 transition-transform duration-200", open && "rotate-180")} strokeWidth={2.5} />
    </button>}
  </div>;
}
