// The page's <video> element while the native player (mpv) plays in its place. On the phone the element
// stays where it is, empty, with the picture behind the page; on Windows it shows mpv's pictures (as a live
// stream: `attach`), and knows nothing else of them. For that time it answers for mpv: its time, state and controls are taken
// over and its events come from there. So everything built on the element - the controls, progress,
// skipping, subtitles' <track>s, picture in picture - works on either player without knowing which.
import type { NativePlayer, NativePlayerEvent } from "@shared/nativePlayer";
import { viewTransform, type ZoomView } from "@/lib/pinchZoom";
import { holdSystemControls } from "./systemControls";
import type { Bars } from "@/lib/letterbox";
import { barsFromLuma } from "@/lib/letterbox";

/** On the page's elements the picture has to be seen through (index.css). */
export const SEE_THROUGH = "data-native-player";

/** A "restart" this soon after a seek, from somewhere else, is of what played before it. */
const STALE_RESTART_MS = 400;
/** A seek within what is loaded is over before this; only a longer one is a wait. */
const SEEK_WAIT_MS = 250;

export interface NativeStart {
  /** Where it starts, in seconds: the element's own seek there changes nothing. */
  position: number;
  paused: boolean;
  speed: number;
  volume: number;
  muted: boolean;
}

export interface NativeVideo {
  /** The element shows mpv's picture itself; else that is behind the page. */
  onPage: boolean;
  handle(event: NativePlayerEvent): void;
  /** The picture's place on screen (lib/pinchZoom); `box` is the player's. */
  setView(view: ZoomView, crop: number, box: { width: number; height: number }): void;
  readBars(): Promise<Bars | null>;
  /** What useLoadGate stops and starts, as it does hls.js. */
  loader: { stopLoad(): void; startLoad(): void };
  setBuffer(seconds: number): void;
  setAudioTrack(id: number): void;
  setBackgroundPaused(value: boolean): void;
  /** True once a picture has been shown. */
  started(): boolean;
  release(): void;
}

const ELEMENT_EVENTS = [
  "loadstart", "progress", "suspend", "abort", "error", "emptied", "stalled", "loadedmetadata", "loadeddata", "canplay", "canplaythrough",
  "playing", "waiting", "seeking", "seeked", "ended", "durationchange", "timeupdate", "play", "pause", "ratechange", "resize", "volumechange",
];
const waitingToDetach = new WeakMap<HTMLVideoElement, () => void>();

const active = new WeakMap<HTMLVideoElement, NativeVideo>();

/** The native player behind `video`, or null while the element plays by itself. */
export function nativeVideoOf(video: HTMLVideoElement | null | undefined): NativeVideo | null {
  return (video && active.get(video)) || null;
}

function ranges(start: number, end: number): TimeRanges {
  const length = end > start ? 1 : 0;
  const at = (value: number) => (index: number) => {
    if (index >= length) throw new DOMException("no such range", "IndexSizeError");
    return value;
  };
  return { length, start: at(start), end: at(end) };
}

export function takeOverVideo(video: HTMLVideoElement, player: NativePlayer, label: string, start: NativeStart): NativeVideo {
  let position = start.position;
  let positionAt = performance.now();
  let duration = NaN;
  let paused = start.paused;
  let backgroundPaused = false;
  let speed = start.speed;
  let volume = start.volume;
  let muted = start.muted;
  let bufferedFrom = start.position;
  let bufferedTo = start.position;
  let readyState = 0;
  let waiting = true;
  let seeking = false;
  let seekedFromAt = 0;
  let ended = false;
  let shown = false;
  let released = false;
  let size = { width: 0, height: 0 };
  let error: { code: number; message: string } | null = null;
  let statistics = { dropped: 0, shown: 0 };
  let buffer = { seconds: 40, hold: false };
  let view: Parameters<NativePlayer["setView"]>[0] | null = null;
  let seekTimer: number | undefined;

  // What the element itself has to say is of the live stream of pictures, not of the episode. Caught on the
  // window, before any listener of the element's hears it; what is told here is not "trusted".
  const attach = player.attach?.bind(player);
  const hush = (event: Event) => {
    if (event.target !== video || !event.isTrusted) return;
    event.stopImmediatePropagation();
    // Stopped by something other than the player's own controls (the system's picture in picture window).
    if (event.type === "pause" && !released) attach?.(video);
  };
  let detach: (() => void) | undefined;
  let controls: ReturnType<typeof holdSystemControls> | undefined;
  if (attach) {
    for (const name of ELEMENT_EVENTS) window.addEventListener(name, hush, true);
    controls = holdSystemControls();
    waitingToDetach.delete(video);
    detach = attach(video);
  }

  const emit = (name: string) => {
    if (released) return;
    controls?.update({ paused, position: now(), duration, speed });
    video.dispatchEvent(new Event(name));
  };
  const running = () => !paused && !waiting && !seeking && !ended && shown;
  const now = () => {
    if (!running()) return position;
    // Between two reports, by the clock - but never far: a report that is late means it is not playing.
    const ahead = Math.min(1, (performance.now() - positionAt) / 1000) * speed;
    return Math.min(position + ahead, Number.isFinite(duration) ? duration : Infinity);
  };
  const setPosition = (value: number) => { position = value; positionAt = performance.now(); };

  const play = async () => {
    if (backgroundPaused) return;
    if (ended) seek(0);
    if (!paused) return;
    setPosition(now());
    paused = false;
    void player.setPaused({ value: false });
    emit("play");
    if (readyState >= 3 && !seeking) emit("playing");
  };
  const pause = () => {
    if (paused) return;
    setPosition(now());
    paused = true;
    void player.setPaused({ value: true });
    emit("pause");
  };
  const seek = (target: number) => {
    if (!Number.isFinite(target)) return;
    const to = Math.max(0, Number.isFinite(duration) ? Math.min(target, duration) : target);
    if (!shown && Math.abs(to - start.position) < 1) return;
    setPosition(to);
    if (to < bufferedFrom || to > bufferedTo) bufferedFrom = bufferedTo = to;
    seeking = true;
    ended = false;
    seekedFromAt = performance.now();
    void player.seek({ position: to });
    emit("seeking");
    emit("timeupdate");
    window.clearTimeout(seekTimer);
    seekTimer = window.setTimeout(() => { if (seeking) { readyState = 1; emit("waiting"); } }, SEEK_WAIT_MS);
  };

  const property = <T>(get: () => T, set?: (value: T) => void): PropertyDescriptor => ({ configurable: true, get, set: set ?? (() => {}) });
  const value = (of: unknown): PropertyDescriptor => ({ configurable: true, writable: true, value: of });
  const overrides: Record<string, PropertyDescriptor> = {
    currentTime: property(now, seek),
    duration: property(() => duration),
    paused: property(() => paused),
    ended: property(() => ended),
    seeking: property(() => seeking),
    readyState: property(() => readyState),
    networkState: property(() => (error ? 3 : 2)),
    buffered: property(() => ranges(bufferedFrom, bufferedTo)),
    error: property(() => error),
    currentSrc: property(() => label),
    videoWidth: property(() => size.width),
    videoHeight: property(() => size.height),
    playbackRate: property(() => speed, (next) => {
      if (next === speed) return;
      setPosition(now());
      speed = next;
      void player.setSpeed({ value: next });
      emit("ratechange");
    }),
    volume: property(() => volume, (next) => {
      if (next === volume) return;
      volume = next;
      void player.setVolume({ value: volume, muted });
      emit("volumechange");
    }),
    muted: property(() => muted, (next) => {
      if (next === muted) return;
      muted = next;
      void player.setVolume({ value: volume, muted });
      emit("volumechange");
    }),
    play: value(play),
    pause: value(pause),
    getVideoPlaybackQuality: value(() => ({ droppedVideoFrames: statistics.dropped, totalVideoFrames: statistics.shown, corruptedVideoFrames: 0, creationTime: performance.now() })),
  };
  Object.defineProperties(video, overrides);

  const seenThrough: Element[] = [];
  for (let element: Element | null = attach ? null : video; element; element = element.parentElement) {
    element.setAttribute(SEE_THROUGH, "");
    seenThrough.push(element);
  }
  const statisticsTimer = window.setInterval(() => {
    if (document.hidden || paused) return;
    void player.statistics().then((next) => { statistics = { dropped: next.dropped ?? statistics.dropped, shown: next.shown ?? statistics.shown }; }, () => undefined);
  }, 5_000);

  const sendBuffer = () => void player.setBuffer(buffer);
  const handle: NativeVideo = {
    onPage: !!attach,
    handle(event) {
      if (released) return;
      switch (event.type) {
        case "loaded":
          if (event.duration > 0) duration = event.duration;
          readyState = Math.max(readyState, 1);
          if (view) void player.setView(view);
          emit("durationchange");
          emit("loadedmetadata");
          return;
        case "duration":
          if (event.duration > 0 && event.duration !== duration) {
            duration = event.duration;
            if (readyState > 0) emit("durationchange");
          }
          return;
        case "size":
          size = { width: event.width, height: event.height };
          emit("resize");
          return;
        case "restart": {
          if (seeking && performance.now() - seekedFromAt < STALE_RESTART_MS && Math.abs(event.position - position) > 2) return;
          const wasSeeking = seeking;
          window.clearTimeout(seekTimer);
          seeking = false;
          waiting = false;
          readyState = 4;
          setPosition(position);
          if (!shown) {
            shown = true;
            emit("loadeddata");
            if (!paused) emit("play");
          }
          if (wasSeeking) emit("seeked");
          emit("timeupdate");
          emit("canplay");
          if (!paused) emit("playing");
          return;
        }
        case "time":
          // While it seeks, what mpv reports may still be of the place it left.
          if (!seeking && event.buffered !== bufferedTo) {
            bufferedTo = Math.max(event.buffered, event.position);
            emit("progress");
          }
          if (seeking || !shown || ended) return;
          setPosition(event.position);
          emit("timeupdate");
          return;
        case "buffering":
          if (event.value === waiting || !shown) return;
          setPosition(now());
          waiting = event.value;
          readyState = waiting ? 2 : 4;
          if (waiting) emit("waiting");
          else {
            emit("canplay");
            if (!paused) emit("playing");
          }
          return;
        case "ended":
          if (ended) return;
          if (Number.isFinite(duration)) setPosition(duration);
          ended = true;
          seeking = false;
          emit("timeupdate");
          if (!paused) {
            paused = true;
            void player.setPaused({ value: true });
            emit("pause");
          }
          emit("ended");
          return;
        case "paused":
          if (paused) return;
          setPosition(now());
          paused = true;
          emit("pause");
          return;
        case "resumed":
          if (backgroundPaused) {
            void player.setPaused({ value: true });
            return;
          }
          if (!paused) return;
          setPosition(position);
          paused = false;
          emit("play");
          if (readyState >= 3) emit("playing");
          return;
        case "error":
          error = { code: 4, message: event.reason };
          return;
        default:
          return;
      }
    },
    setView(next, crop, box) {
      const scale = next.fill ? next.scale * crop : 1;
      // mpv moves the picture by its own size, which past the screen is larger than the box.
      const ratio = size.width && size.height ? size.width / size.height : 16 / 9;
      const coverWidth = Math.max(box.width, box.height * ratio);
      const wide = coverWidth * scale;
      const tall = (coverWidth / ratio) * scale;
      view = { fill: next.fill, scale, panX: wide > 0 ? next.x / wide : 0, panY: tall > 0 ? next.y / tall : 0 };
      void player.setView(view);
    },
    async readBars() {
      if (!shown || seeking) return null;
      const frame = await player.capture({ width: 192, luma: true });
      if (!frame.luma || !frame.width || !frame.height || !frame.part) return null;
      const bytes = Uint8Array.from(atob(frame.luma), (char) => char.charCodeAt(0));
      const seen = barsFromLuma(bytes, frame.width, frame.height);
      return seen && wholeBars(seen, frame.part);
    },
    loader: {
      stopLoad() { buffer = { ...buffer, hold: true }; sendBuffer(); },
      startLoad() { buffer = { ...buffer, hold: false }; sendBuffer(); },
    },
    setBuffer(seconds) {
      if (seconds === buffer.seconds) return;
      buffer = { ...buffer, seconds };
      sendBuffer();
    },
    setAudioTrack: (id) => void player.setAudioTrack({ id }),
    setBackgroundPaused(value) {
      if (backgroundPaused === value) return;
      backgroundPaused = value;
      if (!value) return;
      // A system pause already changed the element, but the native player may still be
      // waiting for audio focus. A deliberate pause cancels that pending resume.
      if (paused) void player.setPaused({ value: true });
      else pause();
    },
    started: () => shown,
    release() {
      if (released) return;
      emit("emptied");
      released = true;
      controls?.release();
      window.clearTimeout(seekTimer);
      window.clearInterval(statisticsTimer);
      for (const name of Object.keys(overrides)) delete (video as unknown as Record<string, unknown>)[name];
      for (const element of seenThrough) element.removeAttribute(SEE_THROUGH);
      if (active.get(video) === handle) active.delete(video);
      for (const name of ELEMENT_EVENTS) window.removeEventListener(name, hush, true);
      // Another stream of mpv's takes the element over at once, and the last picture stays till its first.
      if (detach) {
        const off = detach;
        waitingToDetach.set(video, off);
        queueMicrotask(() => { if (waitingToDetach.get(video) === off) { waitingToDetach.delete(video); off(); } });
      }
    },
  };
  active.set(video, handle);
  emit("loadstart");
  return handle;
}

/** Bars found in the part of the picture on screen, as fractions of the whole picture. */
export function wholeBars(seen: Bars, [left, top, width, height]: number[]): Bars {
  return {
    x: seen.x > 0 ? left + seen.x * width : 0,
    y: seen.y > 0 ? top + seen.y * height : 0,
  };
}

/** Shows `view` on whichever player has the picture. */
export function showView(video: HTMLVideoElement, view: ZoomView, crop: number, box: { width: number; height: number }): void {
  const native = nativeVideoOf(video);
  // Where the element shows the picture itself, it is moved as any other.
  const behind = native && !native.onPage;
  video.style.transform = behind ? "" : viewTransform(view, crop);
  if (behind) native.setView(view, crop, box);
}
