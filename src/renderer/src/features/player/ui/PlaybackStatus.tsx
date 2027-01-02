import { useTranslation } from "react-i18next";
import type { Dispatch, RefObject, SetStateAction } from "react";
import { Loader2, TriangleAlert } from "lucide-react";
import type { PlayerLink } from "@shared/types";

export interface PlaybackStatusProps {
  playbackError: string | null;
  link: PlayerLink | undefined;
  videoRef: RefObject<HTMLVideoElement | null>;
  retryPositionMsRef: RefObject<number | null>;
  setPlaybackError: Dispatch<SetStateAction<string | null>>;
  setBuffering: Dispatch<SetStateAction<boolean>>;
  setPlaybackRetryKey: Dispatch<SetStateAction<number>>;
  unplayable: boolean | undefined;
  unplayableReason: "failed" | "unsupported" | undefined;
  onRetryUnplayable: (() => void) | undefined;
  onChooseAlternative?: (() => void) | undefined;
  sourceSwitching: boolean | undefined;
  switchingSource: boolean;
  buffering: boolean;
}

export function PlaybackStatus({ playbackError, link, videoRef, retryPositionMsRef, setPlaybackError, setBuffering, setPlaybackRetryKey, unplayable, unplayableReason, onRetryUnplayable, onChooseAlternative, sourceSwitching, switchingSource, buffering }: PlaybackStatusProps) {
  const { t } = useTranslation();
  return (
    <>
      {playbackError ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/60 px-8 text-center">
          <TriangleAlert className="h-10 w-10 text-rose-400" strokeWidth={1.75} />
          <p className="select-text text-sm text-zinc-300">{t("common.loadFailed", { message: playbackError })}</p>
          {link && (
            <button
              type="button"
              onClick={() => {
                const video = videoRef.current;
                retryPositionMsRef.current = video && Number.isFinite(video.currentTime) ? video.currentTime * 1000 : null;
                setPlaybackError(null);
                setBuffering(true);
                setPlaybackRetryKey((attempt) => attempt + 1);
              }}
              className="rounded-full bg-rose-500 px-5 py-2 text-sm font-semibold text-white transition-colors hover:bg-rose-400"
            >
              {t("common.retry")}
            </button>
          )}
          {onChooseAlternative && <button type="button" onClick={onChooseAlternative} className="rounded-full bg-white/10 px-5 py-2 text-sm font-semibold text-white hover:bg-white/20">
            {t("watch.chooseAlternative")}
          </button>}
        </div>
      ) : unplayable ? (
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/60 px-8 text-center">
          <TriangleAlert className="h-10 w-10 text-rose-400" strokeWidth={1.75} />
          <p className="text-sm text-zinc-300">{t(unplayableReason === "failed" ? "watch.playerUnavailable" : "watch.unsupportedPlayer")}</p>
          {unplayableReason === "failed" && onRetryUnplayable && (
            <button
              type="button"
              onClick={onRetryUnplayable}
              className="pointer-events-auto rounded-full bg-rose-500 px-5 py-2 text-sm font-semibold text-white transition-colors hover:bg-rose-400"
            >
              {t("common.retry")}
            </button>
          )}
        </div>
      ) : (sourceSwitching || switchingSource || buffering || !link) && (
        // `!link` is the "still deciding what to play" case - the spinner sits over the chrome
        // rather than replacing it, so the settings menu stays reachable throughout.
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/55 backdrop-blur-[1px]">
          <Loader2 className="h-12 w-12 animate-spin text-white/80" strokeWidth={2} />
        </div>
      )}
    </>
  );
}
