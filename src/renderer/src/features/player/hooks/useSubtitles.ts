// Subtitles of the player: the tracks (a source's own, converted to WebVTT, plus files the user
// adds), which one is on, its timing shift and the lines on screen right now. Pure data and
// <track> wiring - dragging the box and drawing it stay in VideoPlayer. Log scope: player:sub.
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import type { PlayerLink } from "@shared/types";
import { playbackUrl } from "@/lib/playbackUrl";
import { streamRequestUrl, usesStreamProxy } from "@/lib/streamProxy";
import { subtitleFormatFromUrl, subtitleTextToVtt, toVtt } from "@/lib/subtitles";
import { clampSubtitleDelay, shiftCues } from "@/lib/subtitleDelay";
import { hibiki } from "@/lib/hibiki";
import { log } from "@/lib/log";
import { nativeVideoOf } from "../source/nativeVideo";
import type { SubtitleOption } from "../types";

function sourceTracks(link: PlayerLink | undefined) {
  const tracks = link?.subtitles ?? [];
  const identities = tracks.map((track) => JSON.stringify([
    track.url.split(/[?#]/, 1)[0], track.label ?? null, track.language ?? null,
    ...(link?.videoId ? [link.videoId] : []),
  ]));
  return tracks.map((track, index) => {
    const identity = identities[index];
    const id = identity && identities.indexOf(identity) === identities.lastIndexOf(identity)
      ? `source:${identity}` : `source:${index}:${track.url}`;
    return { track, id };
  });
}

export function useSubtitles({ link, videoRef }: { link: PlayerLink | undefined; videoRef: RefObject<HTMLVideoElement | null> }) {
  // A locally picked file (see the settings menu's "add subtitle file" action) stays around
  // regardless of dub/quality/player switches - unlike a source-supplied track it was never tied to
  // `link` in the first place, and its `url` is already a converted, ready-to-play blob.
  const [customSubtitles, setCustomSubtitles] = useState<SubtitleOption[]>([]);
  const customUrls = useRef(new Set<string>());
  const mounted = useRef(false);
  // Revokes every locally-added subtitle's blob URL once, on the player's actual teardown - not
  // keyed to `customSubtitles` itself, which would revoke (and break) a URL the moment a *second*
  // file gets added right after the first.
  useEffect(() => {
    const urls = customUrls.current;
    mounted.current = true;
    return () => {
      mounted.current = false;
      urls.forEach((url) => URL.revokeObjectURL(url));
      urls.clear();
    };
  }, []);
  const [selectedSubtitleId, setSelectedSubtitleId] = useState<string | null>(null);
  const [subtitleNeedsSelection, setSubtitleNeedsSelection] = useState(false);
  const subtitleFileInputRef = useRef<HTMLInputElement>(null);
  const addCustomSubtitleFile = async (file: File) => {
    try {
      const text = await file.text();
      if (!mounted.current) return;
      const vtt = subtitleTextToVtt(text) ?? toVtt(subtitleFormatFromUrl(file.name), text);
      const url = URL.createObjectURL(new Blob([vtt], { type: "text/vtt" }));
      customUrls.current.add(url);
      const id = `custom:${crypto.randomUUID()}`;
      setCustomSubtitles((prev) => [...prev, { id, url, label: file.name.replace(/\.[^./]+$/, "") }]);
      setSelectedSubtitleId(id);
    } catch (error) {
      log.error("player:sub", `failed to load local subtitle "${file.name}":`, error instanceof Error ? error.message : String(error));
    }
  };
  // <track> only ever parses WebVTT, and fails without a word on anything else: SRT or ASS behind an
  // address with no extension, an error page, a file a host serves with the wrong type. So every
  // track is fetched here, read by what it holds (lib/subtitles.ts) and handed to <track> as a
  // WebVTT blob; a track that cannot be is left out, with the reason in the log. Keyed on `link` itself (stable across renders that don't actually change it, same as
  // every other effect in this component that reads off it) rather than `link?.subtitles`, which
  // would be a fresh array on every render and re-run this on every keystroke of unrelated state.
  const [resolved, setResolved] = useState<{ link: PlayerLink | undefined; tracks: SubtitleOption[] } | null>(null);
  const tracks = useMemo(() => sourceTracks(link), [link]);
  useEffect(() => {
    const abort = new AbortController();
    const { signal } = abort;
    const blobUrls: string[] = [];
    const proxySessions: string[] = [];
    // On a host with a stream proxy (Android) a subtitle file on another origin is out of reach for
    // <track> and fetch() alike (CORS), so each track gets its own proxy session carrying its
    // headers. Desktop loads it directly, as before.
    const subtitleSource = async (subtitle: { url: string; headers?: Record<string, string> | null }): Promise<string> => {
      const url = playbackUrl(subtitle.url);
      if (!usesStreamProxy()) return url;
      const sessionId = await hibiki.player.registerHeaders(url, subtitle.headers ?? link?.headers ?? null);
      if (signal.aborted) void hibiki.player.unregisterHeaders(sessionId);
      else proxySessions.push(sessionId);
      return streamRequestUrl(sessionId, url);
    };
    const ready = new Map<number, SubtitleOption>();
    const publish = () => setResolved({ link, tracks: [...ready].sort(([a], [b]) => a - b).map(([, track]) => track) });
    publish();
    void Promise.all(tracks.map(async ({ track: subtitle, id }, index) => {
        const label = subtitle.label ?? subtitle.language ?? "?";
        try {
          const urlToFetch = await subtitleSource(subtitle);
          if (signal.aborted) return;
          const response = await fetch(urlToFetch, { signal });
          if (!response.ok) throw new Error(`HTTP ${response.status}${response.headers.get("X-Hibiki-Error") ? ` (${response.headers.get("X-Hibiki-Error")})` : ""}`);
          const text = await response.text();
          if (signal.aborted) return;
          const vtt = subtitleTextToVtt(text);
          if (!vtt) throw new Error(`not a subtitle file (${text.length} bytes, ${response.headers.get("Content-Type") ?? "no type"}): ${JSON.stringify(text.slice(0, 80))}`);
          const url = URL.createObjectURL(new Blob([vtt], { type: "text/vtt" }));
          blobUrls.push(url);
          ready.set(index, { id, url, label, ...(subtitle.language ? { language: subtitle.language } : {}) });
          publish();
        } catch (error) {
          if (!signal.aborted) log.error("player:sub", `subtitle "${label}" failed to load/convert:`, error instanceof Error ? error.message : String(error));
        }
    })).then(() => {
      if (!signal.aborted && tracks.length > 0) {
        log.info("player:sub", `subtitles ready: ${ready.size}/${tracks.length}`);
      }
    });
    return () => {
      abort.abort();
      blobUrls.forEach((url) => URL.revokeObjectURL(url));
      proxySessions.forEach((sessionId) => void hibiki.player.unregisterHeaders(sessionId));
    };
  }, [link, tracks]);
  // Memoized so the two effects below - one of them syncing native <track> state on every change -
  // don't refire on every unrelated render just because a fresh array literal compares unequal.
  const subtitleOptions = useMemo(() => [...(resolved?.link === link ? resolved?.tracks ?? [] : []), ...customSubtitles], [resolved, link, customSubtitles]);
  useEffect(() => {
    if (selectedSubtitleId?.startsWith("source:") && link && !tracks.some((track) => track.id === selectedSubtitleId)) {
      setSelectedSubtitleId(null);
      setSubtitleNeedsSelection(tracks.length > 0);
    }
  }, [link, selectedSubtitleId, tracks]);
  useEffect(() => {
    if (!subtitleNeedsSelection) return;
    const timer = window.setTimeout(() => setSubtitleNeedsSelection(false), 5_000);
    return () => clearTimeout(timer);
  }, [subtitleNeedsSelection]);
  // The only way to actually turn a <track> on/off once it's mounted - matched by DOM order against
  // subtitleOptions, which is exactly the order the <track> elements below are rendered in. The
  // selected one goes to "hidden", not "showing" - active enough to load its cues and fire
  // "cuechange" (see the effect below, which renders them itself), but without the browser's own
  // built-in subtitle box, which always sits flush against the video's bottom edge with no way to
  // move or drag it out from under the controls bar sitting right on top of it.
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    for (let i = 0; i < video.textTracks.length; i++) {
      const option = subtitleOptions[i];
      video.textTracks[i].mode = option && option.id === selectedSubtitleId ? "hidden" : "disabled";
    }
  }, [selectedSubtitleId, subtitleOptions]);
  // The lines actually on screen right now, read off the one "hidden" TextTrack above via its own
  // "cuechange" event rather than polled - a cue's start/end is exact, a rAF/interval poll is not,
  // and the whole reason this exists instead of just using "showing" is precise native rendering.
  // A VTT cue's `.text` can carry a handful of simple markup tags (<i>, <b>, <c>, ...) - stripped
  // rather than rendered, same ceiling Android's own plain-text overlay has (see PlayerSubtitleOverlay
  // in PlayerScreen.kt).
  // For the log: which track was turned on, and whether it then loaded - "subtitles show nothing"
  // is otherwise impossible to tell apart from a track that never arrived.
  const subtitleLoggedRef = useRef<string | null>(null);
  useEffect(() => {
    const video = videoRef.current;
    const index = subtitleOptions.findIndex((option) => option.id === selectedSubtitleId);
    const option = subtitleOptions[index];
    if (!video || !option) {
      if (subtitleLoggedRef.current) log.info("player:sub", "subtitles off");
      subtitleLoggedRef.current = null;
      return;
    }
    if (subtitleLoggedRef.current !== option.id) log.info("player:sub", `subtitles on: "${option.label}"`);
    subtitleLoggedRef.current = option.id;
    const element = video.querySelectorAll("track")[index];
    if (!element) return;
    const onLoad = () => log.info("player:sub", `subtitles "${option.label}" loaded: ${element.track.cues?.length ?? 0} cue(s)`);
    const onError = () => log.warn("player:sub", `subtitles "${option.label}" failed to load`);
    if (element.readyState === HTMLTrackElement.LOADED) onLoad();
    else if (element.readyState === HTMLTrackElement.ERROR) onError();
    element.addEventListener("load", onLoad);
    element.addEventListener("error", onError);
    return () => {
      element.removeEventListener("load", onLoad);
      element.removeEventListener("error", onError);
    };
  }, [selectedSubtitleId, subtitleOptions]);

  // --- subtitle timing (lib/subtitleDelay.ts) ---
  // Per track, by its option id, for as long as this player is open: a locally added file keeps its
  // shift from episode to episode (it stays in the list), a source's track starts in sync again.
  const [subtitleDelays, setSubtitleDelays] = useState<Record<string, number>>({});
  const selectedSubtitleDelay = selectedSubtitleId ? (subtitleDelays[selectedSubtitleId] ?? 0) : 0;
  const [subtitleDelayNotice, setSubtitleDelayNotice] = useState<{ ms: number; id: number } | null>(null);
  useEffect(() => {
    if (!subtitleDelayNotice) return;
    const timer = setTimeout(() => setSubtitleDelayNotice(null), 1200);
    return () => clearTimeout(timer);
  }, [subtitleDelayNotice]);
  // Read through refs so the keyboard handler (attached once) always moves the track now on.
  const selectedSubtitleIdRef = useRef(selectedSubtitleId);
  selectedSubtitleIdRef.current = selectedSubtitleId;
  const subtitleDelaysRef = useRef(subtitleDelays);
  subtitleDelaysRef.current = subtitleDelays;
  /** Moves the selected track by `deltaMs`; null puts it back in sync. */
  const changeSubtitleDelay = useCallback((deltaMs: number | null) => {
    const id = selectedSubtitleIdRef.current;
    if (!id) return;
    const next = deltaMs === null ? 0 : clampSubtitleDelay((subtitleDelaysRef.current[id] ?? 0) + deltaMs);
    setSubtitleDelays((prev) => ({ ...prev, [id]: next }));
    setSubtitleDelayNotice({ ms: next, id: Date.now() });
  }, []);
  // How far each loaded track's cues have already been moved - they are shifted where they are, so a
  // change only moves them by the difference. Keyed by the TextTrack itself: a re-rendered <track>
  // is a fresh one, with its cues back where the file put them.
  const appliedDelaysRef = useRef(new WeakMap<TextTrack, number>());
  useEffect(() => {
    const video = videoRef.current;
    const index = subtitleOptions.findIndex((option) => option.id === selectedSubtitleId);
    const element = index >= 0 ? video?.querySelectorAll("track")[index] : undefined;
    if (!element) return;
    const apply = () => {
      const track = element.track;
      if (!track.cues) return;
      shiftCues(track.cues as unknown as ArrayLike<TextTrackCue>, selectedSubtitleDelay - (appliedDelaysRef.current.get(track) ?? 0));
      appliedDelaysRef.current.set(track, selectedSubtitleDelay);
    };
    // The cues arrive once the track has loaded, which turning it on starts.
    apply();
    element.addEventListener("load", apply);
    return () => element.removeEventListener("load", apply);
  }, [selectedSubtitleId, subtitleOptions, selectedSubtitleDelay]);

  const [activeSubtitleLines, setActiveSubtitleLines] = useState<string[]>([]);
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !selectedSubtitleId) {
      setActiveSubtitleLines([]);
      return;
    }
    const index = subtitleOptions.findIndex((option) => option.id === selectedSubtitleId);
    const track = index >= 0 ? video.textTracks[index] : undefined;
    if (!track) {
      setActiveSubtitleLines([]);
      return;
    }
    // The lines are worked out from the cues and the current time rather than read from
    // `activeCues`: while paused the browser doesn't recompute those, so a seek or a timing shift
    // (see subtitleDelays) left the old line on screen. "cuechange" still says when to look.
    const onCueChange = () => {
      const cues = track.cues;
      const time = video.currentTime;
      const lines: string[] = [];
      for (let i = 0; i < (cues?.length ?? 0); i++) {
        const cue = cues![i];
        if (cue.startTime > time || cue.endTime <= time) continue;
        const text = "text" in cue ? String((cue as VTTCue).text) : "";
        if (text) lines.push(text.replace(/<[^>]+>/g, ""));
      }
      setActiveSubtitleLines((prev) => (prev.length === lines.length && prev.every((line, i) => line === lines[i]) ? prev : lines));
    };
    track.addEventListener("cuechange", onCueChange);
    video.addEventListener("seeked", onCueChange);
    // With mpv playing, the element's own clock stands still and no cue ever "changes".
    const timer = window.setInterval(() => { if (nativeVideoOf(video) && !video.paused) onCueChange(); }, 80);
    onCueChange();
    return () => {
      track.removeEventListener("cuechange", onCueChange);
      video.removeEventListener("seeked", onCueChange);
      window.clearInterval(timer);
      setActiveSubtitleLines([]);
    };
    // The shift is listed so a change shows at once, paused or not - the effect above has already
    // moved the cues by the time this runs.
  }, [selectedSubtitleId, subtitleOptions, selectedSubtitleDelay]);
  return {
    subtitleOptions,
    subtitleNeedsSelection: subtitleNeedsSelection && selectedSubtitleId === null,
    selectedSubtitleId,
    setSelectedSubtitleId,
    subtitleFileInputRef,
    addCustomSubtitleFile,
    selectedSubtitleDelay,
    subtitleDelayNotice,
    selectedSubtitleIdRef,
    changeSubtitleDelay,
    activeSubtitleLines,
  };
}
