import { useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { motion } from "motion/react";
import { ArrowLeft, ExternalLink } from "lucide-react";
import { SmoothImage } from "@/components/SmoothImage";
import { PosterImage } from "@/components/PosterImage";
import { cn } from "@/lib/cn";
import { resizedBackdropUrl } from "@/lib/titleLogo";
import { TitleLogoImage } from "./TitleLogoImage";

function fadeDown(solid: number): React.CSSProperties {
  const mask = `linear-gradient(to bottom, #000 ${solid}%, transparent)`;
  return { maskImage: mask, WebkitMaskImage: mask };
}

/**
 * Phone only: the title's art across the top of its page, running under the status bar and fading into
 * the page, plus round Back and open-on-site buttons that stay over it.
 *
 * Nothing here waits: the poster, known from the card that was tapped, is the art from the first frame. The
 * wide art and the logo come from a lookup of their own, so each fades in over it once its picture has
 * actually loaded, taking no place in the layout - a title without them simply stays as it opened.
 */
export function MobileTitleChrome({ posterUrl, backdropUrl, logoUrl, siteUrl, bell }: { posterUrl?: string | null; backdropUrl: string | null; logoUrl: string | null; siteUrl?: string | null; bell?: React.ReactNode }) {
  const { t } = useTranslation();
  const router = useRouter();
  const navigate = useNavigate();
  // Kept by address, so moving on to another title starts from its poster again.
  const [loadedBackdrop, setLoadedBackdrop] = useState<string | null>(null);
  const wide = backdropUrl !== null && loadedBackdrop === backdropUrl;
  const fade = "transition-opacity duration-500 ease-out motion-reduce:transition-none";
  // Dense enough to read over the page's text once it scrolls underneath, not only over artwork.
  const button = "flex h-10 w-10 items-center justify-center rounded-full bg-black/60 text-white ring-1 ring-white/10 backdrop-blur-md active:bg-black/80";
  return <>
    {/* Each picture dissolves into whatever is behind the page (a mask, as the profile banner does) - a fade
        to the plain background colour cut off hard against a background theme's own tint. In each, dark only
        at the top, behind the status bar and the round buttons. */}
    {/* The poster is tall and is shown from its top, with room to run on behind the text, under a wash of the
        page's own colour so that reads in either theme. */}
    {posterUrl && <div className={cn("absolute inset-x-0 -z-10 h-[calc(26rem+var(--safe-top))] overflow-hidden", fade, wide && "opacity-0")} style={{ top: "calc(-1 * var(--safe-top))", ...fadeDown(40) }}>
      <PosterImage src={posterUrl} alt="" className="h-full w-full object-cover object-top" />
      <div className="absolute inset-0" style={{ background: "linear-gradient(to bottom, rgb(0 0 0 / 0.4), transparent 20%, rgb(var(--color-bg) / 0.55) 40%, rgb(var(--color-bg) / 0.85) 54%, rgb(var(--color-bg) / 0.92))" }} />
    </div>}
    {/* The wide art keeps its own 16:9, so nothing is cut off its sides: it ends about where the name
        begins. Only a screen much narrower or wider than a phone's crops it. */}
    {backdropUrl && <div key={backdropUrl} className={cn("absolute inset-x-0 -z-10 aspect-video max-h-[calc(19rem+var(--safe-top))] min-h-[calc(12.5rem+var(--safe-top))] overflow-hidden", fade, !wide && "opacity-0")} style={{ top: "calc(-1 * var(--safe-top))", ...fadeDown(62) }}>
      <SmoothImage src={resizedBackdropUrl(backdropUrl)} alt="" onLoad={() => setLoadedBackdrop(backdropUrl)} className="h-full w-full object-cover object-[center_22%]" />
      <div className="absolute inset-0" style={{ background: "linear-gradient(to bottom, rgb(0 0 0 / 0.45), transparent 35%)" }} />
    </div>}
    {/* The logo, centred on the clear part of the art: between the round buttons' row and the name
        (Overview starts it at 11.5rem). */}
    <TitleLogoImage url={logoUrl} className="absolute inset-x-0 top-12 -z-10 h-32 items-center justify-center" imageClassName="h-24 w-[min(70%,18rem)] object-contain" />
    {createPortal(<div className="pointer-events-none fixed inset-x-0 z-40 flex justify-between px-3" style={{ top: "calc(0.375rem + var(--safe-top))" }}>
      <button
        type="button"
        aria-label={t("detail.back")}
        className={cn(button, "pointer-events-auto")}
        onClick={() => {
          // Opened straight onto this page (a deep link) there is nothing behind it: home instead.
          const index = (window.history.state as { __TSR_index?: number } | null)?.__TSR_index ?? 0;
          if (index > 0) router.history.back();
          else void navigate({ to: "/" });
        }}
      >
        <ArrowLeft className="h-5 w-5" strokeWidth={2.25} />
      </button>
      {/* Known once the title has loaded: fade in then, beside the back button that is always there. */}
      <div className="flex gap-2">
      {bell}
      {siteUrl && <motion.a
        href={siteUrl}
        target="_blank"
        rel="noreferrer"
        aria-label={t("detail.openOnSite")}
        initial={{ opacity: 0, scale: 0.85 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 0.2, ease: "easeOut" }}
        className={cn(button, "pointer-events-auto")}
      ><ExternalLink className="h-[18px] w-[18px]" strokeWidth={2} /></motion.a>}
      </div>
    </div>, document.body)}
  </>;
}
