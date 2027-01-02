// The settings menu's dub / player / quality / audio picks: the options across this episode's links,
// starting the switch to the picked one, and showing the pick until the real link catches up. Log scope: player:load.
import { useCallback, useEffect, useState, type Dispatch, type RefObject, type SetStateAction } from "react";
import type { PlayerLink } from "@shared/types";
import { audioTrackOptions, pickLinkForAudioTrack, pickLinkForDimension, pickLinkForQuality, playerOptions, qualityOptions, translationOptions } from "@/lib/playerLinks";
import { log } from "@/lib/log";
import { streamKey } from "../streamPolicy";
import type { HlsAudioState, PendingSourceSwitch } from "../types";

export function useLinkSelection({
  link, availableLinks, onSelectLink, sourceSwitching, switchingSource, videoRef, currentTime, duration, playing,
  armPlaybackTimeout, setSettingsOpen, setBuffering, setSwitchingSource, pendingSourceSwitchRef, frozenDisplayRef,
}: {
  link: PlayerLink | undefined;
  availableLinks: PlayerLink[] | undefined;
  onSelectLink: ((link: PlayerLink) => void) | undefined;
  sourceSwitching: boolean | undefined;
  switchingSource: boolean;
  videoRef: RefObject<HTMLVideoElement | null>;
  currentTime: number;
  duration: number;
  playing: boolean;
  armPlaybackTimeout: (stage: "startup" | "buffering") => void;
  setSettingsOpen: Dispatch<SetStateAction<boolean>>;
  setBuffering: Dispatch<SetStateAction<boolean>>;
  setSwitchingSource: Dispatch<SetStateAction<boolean>>;
  pendingSourceSwitchRef: RefObject<PendingSourceSwitch | null>;
  frozenDisplayRef: RefObject<{ time: number; duration: number } | null>;
}) {
  // Translation/player/quality picking: distinct, non-empty values across every link this episode
  // could play through - PlayerSettingsMenu only shows a picker for whichever of these actually
  // has more than one option (some episodes only ever resolve to a single stream). A source can
  // vary any of the three independently per link (confirmed against yummy-anime.js: every link
  // carries its own `translation` - dub studio - *and* `playerName`, decoupled from each other).
  const [pendingSelection, setPendingSelection] = useState<Partial<Pick<PlayerLink, "translation" | "playerName" | "quality" | "audioTrack">> | null>(null);
  const links = availableLinks ?? (link ? [link] : []);
  // Which link each of these maps to lives in lib/playerLinks - see the note at the top of that
  // file. What stays here is only the UI's own concern: reflecting the pick immediately.
  const translationValues = translationOptions(links);
  const playerValues = playerOptions(links);
  const qualityValues = link ? qualityOptions(links, link) : [];
  const audioTrackValues = link ? audioTrackOptions(links, link) : [];
  // Audio tracks inside the HLS stream itself (lib/hlsAudio) - offered in the same menu when the
  // links don't already split the sound into streams of their own.
  const [hlsAudio, setHlsAudio] = useState<HlsAudioState | null>(null);
  useEffect(() => setHlsAudio(null), [link?.url]);
  const hlsAudioInMenu = audioTrackValues.length <= 1 && hlsAudio !== null ? hlsAudio : null;
  const beginSourceSwitch = useCallback((target?: PlayerLink): boolean => {
    if (target && link && target.type === link.type && streamKey(target) === streamKey(link)) return false;

    const video = videoRef.current;
    const pending = pendingSourceSwitchRef.current;
    const position = pending?.position ?? (video && Number.isFinite(video.currentTime) ? video.currentTime : currentTime);
    pendingSourceSwitchRef.current = {
      from: streamKey(link) ?? null,
      position,
      resume: pending?.resume ?? (video ? !video.paused : playing),
    };
    frozenDisplayRef.current ??= { time: position, duration };
    video?.pause();
    setSettingsOpen(false);
    setBuffering(true);
    armPlaybackTimeout("startup");
    setSwitchingSource(true);
    return true;
  }, [currentTime, duration, link, playing, armPlaybackTimeout]);
  /** Whether the pick actually moved playback somewhere. */
  const selectDimension = (changed: Partial<Pick<PlayerLink, "translation" | "playerName" | "quality">>): boolean => {
    // With no link resolved yet there is nothing to keep the other two dimensions *close* to, so
    // the pick is just "the first link carrying what was asked for" - which is exactly what this
    // menu is for in that state: getting off a player that isn't coming back.
    const next = link
      ? pickLinkForDimension(links, link, changed)
      : links.find((candidate) =>
          (Object.entries(changed) as [keyof typeof changed, string | null | undefined][])
            .every(([key, value]) => candidate[key] === value));
    if (!next) {
      log.info("player:load", `no link carries ${JSON.stringify(changed)}, leaving playback where it is`);
      return false;
    }
    if (!beginSourceSwitch(next)) return false;
    onSelectLink?.(next);
    return true;
  };
  // The menu is only told a pick took effect once it has. Announcing it up front - which is what
  // selectQuality below has always been careful not to do - left the menu showing a dub that was
  // never switched to when no link carried it, and nothing afterwards to correct it: the effect
  // that clears a pending pick keys off the link and the switching flags, none of which move when
  // nothing happened.
  const selectTranslation = (translation: string) => { if (selectDimension({ translation })) setPendingSelection({ translation }); };
  const selectPlayerName = (playerName: string) => { if (selectDimension({ playerName })) setPendingSelection({ playerName }); };
  const selectQuality = (quality: string) => {
    const candidate = link ? pickLinkForQuality(links, link, quality) : undefined;
    if (candidate && beginSourceSwitch(candidate)) { setPendingSelection({ quality }); onSelectLink?.(candidate); }
  };
  const selectAudioTrack = (audioTrack: string) => {
    const candidate = link ? pickLinkForAudioTrack(links, link, audioTrack) : undefined;
    if (candidate && beginSourceSwitch(candidate)) { setPendingSelection({ audioTrack }); onSelectLink?.(candidate); }
  };
  // What the settings menu should *say* is selected. An EMBED pick isn't a `link` swap: the parent
  // has to resolve it over the network first (see the watch route's selectLink), so reading these
  // straight off `link` left the menu showing the old player/quality for as long as that took,
  // making the pick feel like it hadn't registered. Show the pick right away and let the real link
  // catch up - the effect below drops it again as soon as it does.
  const shownTranslation = pendingSelection?.translation ?? link?.translation ?? undefined;
  const shownPlayerName = pendingSelection?.playerName ?? link?.playerName ?? undefined;
  const shownQuality = pendingSelection?.quality ?? link?.quality ?? undefined;
  const shownAudioTrack = pendingSelection?.audioTrack ?? link?.audioTrack ?? undefined;

  // Drop the optimistic pick once it can no longer differ from reality: either `link` itself
  // changed (a non-EMBED pick applies synchronously) or the parent finished resolving the EMBED
  // one. Both cases end with `link` being the source of truth again, including when resolution
  // failed and the pick simply didn't take.
  useEffect(() => {
    if (!sourceSwitching && !switchingSource) setPendingSelection(null);
  }, [link, sourceSwitching, switchingSource]);
  return {
    translationValues, playerValues, qualityValues, audioTrackValues, setHlsAudio, hlsAudioInMenu, beginSourceSwitch,
    selectTranslation, selectPlayerName, selectQuality, selectAudioTrack, shownTranslation, shownPlayerName, shownQuality, shownAudioTrack,
  };
}
