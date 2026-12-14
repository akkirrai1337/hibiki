// Log scope: player:power.
import { useEffect, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from "react";
import type { TFunction } from "i18next";
import type Hls from "hls.js";
import type { PlayerLink } from "@shared/types";
import { hibiki } from "@/lib/hibiki";
import { log } from "@/lib/log";
import { logPlayRequestFailure, pipLabels } from "../playerUtils";

export function useDevicePip({
  videoRef, hlsInstanceRef, link, unplayable, playing, buffering, onPrevEpisode, onNextEpisode, t, setSettingsOpen, setEpisodeListOpen, setControlsVisible,
}: {
  videoRef: RefObject<HTMLVideoElement | null>;
  hlsInstanceRef: RefObject<Hls | null>;
  link: PlayerLink | undefined;
  unplayable: boolean | undefined;
  playing: boolean;
  buffering: boolean;
  onPrevEpisode: (() => void) | undefined;
  onNextEpisode: (() => void) | undefined;
  t: TFunction;
  setSettingsOpen: Dispatch<SetStateAction<boolean>>;
  setEpisodeListOpen: Dispatch<SetStateAction<boolean>>;
  setControlsVisible: Dispatch<SetStateAction<boolean>>;
}) {
  // --- the phone's picture in picture (as the Kotlin app has it) ---
  // The window shows only the picture (and subtitles); its buttons are previous / play-pause / next,
  // plus "audio only" (the window goes, the sound goes on). Leaving the app otherwise pauses, as
  // the Kotlin player does, and coming back resumes what was playing.
  const pip = hibiki.device?.pip;
  const [pipActive, setPipActive] = useState(false);
  const pipActiveRef = useRef(false);
  const audioOnlyRef = useRef(false);
  const pipHandlers = useRef({ togglePlay: () => {}, previous: () => {}, next: () => {} });
  pipHandlers.current = {
    togglePlay: () => {
      const video = videoRef.current;
      if (!video) return;
      if (video.paused) void video.play().catch((error: unknown) => logPlayRequestFailure("picture in picture", error));
      else video.pause();
    },
    previous: () => onPrevEpisode?.(),
    next: () => onNextEpisode?.(),
  };
  useEffect(() => {
    if (!pip) return;
    const offMode = pip.onModeChange((active) => {
      pipActiveRef.current = active;
      setPipActive(active);
      if (active) { setSettingsOpen(false); setEpisodeListOpen(false); }
    });
    const offAction = pip.onAction((action) => {
      if (action === "toggle") pipHandlers.current.togglePlay();
      else if (action === "previous") pipHandlers.current.previous();
      else if (action === "next") pipHandlers.current.next();
      else if (action === "audioOnly") {
        audioOnlyRef.current = true;
        void videoRef.current?.play().catch(() => undefined);
        hibiki.device?.minimize();
      }
    });
    let resumeOnReturn = false;
    // Audio only: nobody sees the picture, so the stream drops to its lightest rendition until
    // the app is back (streams with several renditions; see the desktop twin further down).
    let cappingBeforeAudioOnly: number | null = null;
    const onVisibility = () => {
      const hls = hlsInstanceRef.current;
      if (hls && hls.levels.length > 1) {
        if (document.hidden && audioOnlyRef.current && cappingBeforeAudioOnly === null) {
          cappingBeforeAudioOnly = hls.autoLevelCapping;
          hls.autoLevelCapping = 0;
          log.info("player:power", "audio only: lightest rendition until the app is back");
        } else if (!document.hidden && cappingBeforeAudioOnly !== null) {
          hls.autoLevelCapping = cappingBeforeAudioOnly;
          cappingBeforeAudioOnly = null;
        }
      }
      const video = videoRef.current;
      if (!video) return;
      if (document.hidden) {
        // The small window closed, or the app left without one: pause - unless it's audio only.
        if (pipActiveRef.current || audioOnlyRef.current) return;
        resumeOnReturn = !video.paused;
        video.pause();
      } else {
        audioOnlyRef.current = false;
        if (resumeOnReturn) void video.play().catch(() => undefined);
        resumeOnReturn = false;
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      offMode();
      offAction();
      document.removeEventListener("visibilitychange", onVisibility);
      // Off the player: no window to go to on leaving the app.
      pip.update({ enabled: false, playing: false, hasPrevious: false, hasNext: false, labels: pipLabels(t) });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- handlers are read through pipHandlers
  }, [pip]);
  useEffect(() => {
    if (!pip) return;
    const video = videoRef.current;
    pip.update({
      enabled: !!link && !unplayable,
      playing,
      hasPrevious: !!onPrevEpisode,
      hasNext: !!onNextEpisode,
      width: video?.videoWidth || undefined,
      height: video?.videoHeight || undefined,
      labels: pipLabels(t),
    });
  }, [pip, link, unplayable, playing, onPrevEpisode, onNextEpisode, t, buffering]);
  const enterPip = () => {
    if (!pip) return;
    setControlsVisible(false);
    void pip.enter();
  };
  return { pip, pipActive, enterPip };
}
