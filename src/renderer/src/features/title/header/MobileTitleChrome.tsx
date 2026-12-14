import { createPortal } from "react-dom";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { motion } from "motion/react";
import { ArrowLeft, ExternalLink } from "lucide-react";
import { SmoothImage } from "@/components/SmoothImage";
import { PosterImage } from "@/components/PosterImage";
import { cn } from "@/lib/cn";
import { resizedBackdropUrl } from "@/lib/titleLogo";

/**
 * Phone only: the poster as artwork across the top of the title page, running under the status
 * bar and fading into the page, plus round Back and open-on-site buttons that stay over it.
 */
export function MobileTitleChrome({ posterUrl, backdropUrl, artPending, siteUrl, bell }: { posterUrl?: string | null; backdropUrl: string | null; artPending: boolean; siteUrl?: string | null; bell?: React.ReactNode }) {
  const { t } = useTranslation();
  const router = useRouter();
  const navigate = useNavigate();
  // Dense enough to read over the page's text once it scrolls underneath, not only over artwork.
  const button = "flex h-10 w-10 items-center justify-center rounded-full bg-black/60 text-white ring-1 ring-white/10 backdrop-blur-md active:bg-black/80";
  return <>
    {/* Dissolves into whatever is behind the page (a mask, as the profile banner does) - a fade to the
        plain background colour cut off hard against a background theme's own tint. */}
    <div
      className="absolute inset-x-0 -z-10 overflow-hidden"
      style={{
        top: "calc(-1 * var(--safe-top))",
        height: "calc(19rem + var(--safe-top))",
        maskImage: "linear-gradient(to bottom, #000 50%, transparent)",
        WebkitMaskImage: "linear-gradient(to bottom, #000 50%, transparent)",
      }}
    >
      {/* The title's wide art when it has some, as the desktop header; else its poster. Nothing while that
          is still being looked up, so the poster does not flash and give way. */}
      {backdropUrl ? <SmoothImage src={resizedBackdropUrl(backdropUrl)} alt="" className="h-full w-full object-cover object-[center_22%] opacity-90" />
        : !artPending && posterUrl ? <PosterImage src={posterUrl} alt="" className="h-full w-full object-cover object-[center_22%] opacity-75" /> : null}
      {/* Dark only at the top, behind the status bar and the round buttons; below, a wash of the page's
          own colour, so the title over it reads in either theme. */}
      <div className="absolute inset-0" style={{ background: backdropUrl
        // Wide art is busy where the header's text lies over it: the page's colour comes in sooner and deeper.
        ? "linear-gradient(to bottom, rgb(0 0 0 / 0.45), transparent 22%, rgb(var(--color-bg) / 0.45) 52%, rgb(var(--color-bg) / 0.92) 82%)"
        : "linear-gradient(to bottom, rgb(0 0 0 / 0.45), rgb(var(--color-bg) / 0.3) 40%, rgb(var(--color-bg) / 0.65))" }} />
    </div>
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
