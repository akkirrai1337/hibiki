import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { motion } from "motion/react";
import { Loader2, Play } from "lucide-react";
import type { LibraryCategory, LibraryEntry, PlaybackGroup } from "@shared/types";
import type { ContinueTarget } from "./continue";
import { LibraryButton } from "./header/LibraryButton";

export function MobileActionBar({ sourceId, animeId, libraryEntry, setLibraryCategory, removeFromLibrary, continueTarget, activeGroup, episodesLoading, hidden = false, download }: {
  sourceId: string;
  animeId: string;
  libraryEntry: LibraryEntry | undefined;
  setLibraryCategory: (category: LibraryCategory) => void;
  removeFromLibrary: () => void;
  continueTarget: ContinueTarget | null;
  activeGroup: PlaybackGroup | undefined;
  episodesLoading: boolean;
  /** Down at the comments, their field takes this place (CommentBar). */
  hidden?: boolean;
  /** A film's download button. */
  download?: ReactNode;
}) {
  const { t } = useTranslation();
  return createPortal(<>
    {/* The page dims into its own colour under the buttons, so the text passing behind them does not
        show between and around them. */}
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-30 bg-linear-to-t from-bg via-bg/80 to-transparent" style={{ height: "calc(6.5rem + var(--safe-bottom))" }} />
    {/* The page's two actions, pinned under the thumb: keep it (library), and watch. They need the
        title, so they arrive with it - rising in rather than popping up. */}
    <motion.div
      initial={{ opacity: 0, y: 18 }}
      animate={hidden ? { opacity: 0, y: 18 } : { opacity: 1, y: 0 }}
      inert={hidden}
      transition={{ duration: 0.24, ease: [0.2, 0.8, 0.2, 1] }}
      className="fixed inset-x-3 z-40 flex items-center gap-2.5"
      style={{ bottom: "calc(0.75rem + var(--safe-bottom))" }}
    >
      <LibraryButton category={libraryEntry?.category ?? null} onSelect={setLibraryCategory} onRemove={removeFromLibrary} />
      {download}
      {continueTarget && activeGroup ? (
        <Link
          to="/watch/$sourceId/$animeId/$groupId/$episodeId"
          params={{ sourceId, animeId, groupId: activeGroup.id, episodeId: continueTarget.episode.id }}
          className="flex h-13 min-w-0 flex-1 items-center justify-center gap-2 rounded-full bg-text px-4 text-[15px] font-bold text-bg shadow-[0_10px_30px_rgba(0,0,0,0.5)] active:scale-[0.98]"
        >
          <Play className="ml-0.5 h-4 w-4 shrink-0 fill-current" strokeWidth={0} />
          <span className="truncate">{continueTarget.label}</span>
        </Link>
      ) : (
        <span className="flex h-13 flex-1 items-center justify-center gap-2 rounded-full bg-app-popover text-sm font-semibold text-muted shadow-[0_10px_30px_rgba(0,0,0,0.5)]">{episodesLoading && <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2.25} />}{episodesLoading ? t("detail.loadingEpisodes") : t("detail.noEpisodes")}</span>
      )}
    </motion.div>
  </>, document.body  );
}
