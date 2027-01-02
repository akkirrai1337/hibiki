// Log scope: player:power.
import { useEffect, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from "react";
import type { TFunction } from "i18next";
import type Hls from "hls.js";
import type { PlayerLink } from "@shared/types";
import { hibiki } from "@/lib/hibiki";
import { log } from "@/lib/log";
import { logPlayRequestFailure, pipLabels } from "../playerUtils";
import { setPictureUnseen } from "../renditionCap";
import { nativeVideoOf } from "../source/nativeVideo";

type PipPort = NonNullable<NonNullable<typeof hibiki.device>["pip"]>;
const pipSessions = new WeakMap<PipPort, { active: boolean; listeners: Set<(active: boolean) => void> }>();

function pipSession(pip: PipPort) {
  let session = pipSessions.get(pip);
  if (!session) {
    const current = { active: false, listeners: new Set<(active: boolean) => void>() };
    pipSessions.set(pip, current);
    // The Android window outlives individual episodes, including the gap between players.
    pip.onModeChange((active) => {
      current.active = active;
      current.listeners.forEach((listener) => listener(active));
    });
    session = current;
  }
  return session;
}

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
  const [pipActive, setPipActive] = useState(() => pip ? pipSessions.get(pip)?.active ?? false : false);
  const pipActiveRef = useRef(pipActive);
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
    let backgroundPaused = false;
    // Audio only: nobody sees the picture, so the stream drops to its lightest rendition until
    // the app is back (streams with several renditions; see the desktop twin further down).
    let unseen = false;
    const onVisibility = () => {
      const hls = hlsInstanceRef.current;
      if (hls && hls.levels.length > 1) {
        if (document.hidden && audioOnlyRef.current && !unseen) {
          unseen = true;
          setPictureUnseen(hls, "audioOnly", true);
          log.info("player:power", "audio only: lightest rendition until the app is back");
        } else if (!document.hidden && unseen) {
          unseen = false;
          setPictureUnseen(hls, "audioOnly", false);
        }
      }
      const video = videoRef.current;
      if (!video) return;
      const shouldPause = document.hidden && !pipActiveRef.current && !audioOnlyRef.current;
      if (shouldPause && !backgroundPaused) {
        backgroundPaused = true;
        resumeOnReturn = !video.paused;
        const native = nativeVideoOf(video);
        if (native) native.setBackgroundPaused(true);
        else video.pause();
      } else if (!shouldPause && backgroundPaused) {
        backgroundPaused = false;
        nativeVideoOf(video)?.setBackgroundPaused(false);
        if (resumeOnReturn) void video.play().catch(() => undefined);
        resumeOnReturn = false;
      }
      if (!document.hidden) audioOnlyRef.current = false;
    };
    const session = pipSession(pip);
    const onMode = (active: boolean) => {
      pipActiveRef.current = active;
      setPipActive(active);
      if (active) { setSettingsOpen(false); setEpisodeListOpen(false); }
      onVisibility();
    };
    session.listeners.add(onMode);
    onMode(session.active);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      session.listeners.delete(onMode);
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
  const enterPip = async () => {
    if (!pip) return;
    if (await pip.enter().catch(() => false)) setControlsVisible(false);
  };
  return { pip, pipActive, enterPip };
}
