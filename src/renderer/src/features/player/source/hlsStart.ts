// Resuming mid-episode when the stream's segments don't begin with a keyframe (Kodik: a keyframe every
// 7.5 s, a segment every 6). A picture can only start at a keyframe, and hls.js starts at the segment
// holding the position. When the keyframe is further on, it jumps there - seconds of the episode lost -
// or (1.7.5) never starts; with no keyframe in the segment at all it makes a buffer for the sound only
// and never gets a picture: an endless spinner.
//
// So the start goes the way mpv's seek does: back to the keyframe before the position, then on to the
// position itself. Where keyframes are is known only from the segments, so the start is tried as is, and
// one seen going wrong is made again a segment earlier, until the picture begins at or before the
// position. A start that goes right costs nothing extra.
//
// Each try is a new hls.js instance: an instance remembers a segment without a picture as a gap and skips
// it from then on, even after loadSource().
import type Hls from "hls.js";
import type { Events, HlsListeners } from "hls.js";

/** How far past the wanted position the picture may begin: a few frames, never a part of a scene. */
export const START_TOLERANCE_SECONDS = 0.5;
/** Into the previous segment by this much: past any rounding between the playlist's times and the media's. */
const STEP_BACK_SECONDS = 0.5;

/** The buffered range playback from `position` would use: the first that ends after it. */
export function rangeFrom(buffered: TimeRanges, position: number): { start: number; end: number } | null {
  for (let index = 0; index < buffered.length; index += 1) {
    if (buffered.end(index) > position) return { start: buffered.start(index), end: buffered.end(index) };
  }
  return null;
}

/**
 * Sees the start of `hls` at `from` through until `target` can be played (seconds; the same on the first
 * try). `onTooLate` is called at most once, outside hls.js's own event, when the picture can't begin by
 * `target` from there: with where to try next. Returns its undo.
 */
export function guardHlsStart({ engine, hls, video, from, target, onTooLate }: {
  engine: Pick<typeof Hls, "Events" | "ErrorDetails">;
  hls: Hls;
  video: HTMLVideoElement;
  from: number;
  target: number;
  onTooLate: (earlier: number, why: string) => void;
}): () => void {
  const firstTry = from === target;
  let timer: number | null = null;
  let pictureStarted = false;
  /** Where this start has put the element; anywhere else, the person has moved it. */
  let placedAt = from;
  /** The speed to give back once the position is reached: until then the earlier part isn't played. */
  let heldRate: number | null = null;

  // The player seeks to `target` as soon as the length is known, and hls.js loads wherever the element
  // is: an earlier start keeps it at `from` until there is something to show. Undone right there, or -
  // should the player's own listener run after this one - before hls.js hears of the seek (on capture)
  // or acts on the first segment.
  let playerSeekDue = !firstTry;
  const undoPlayerSeek = () => {
    if (!playerSeekDue || video.currentTime === 0 || Math.abs(video.currentTime - target) > 1) return;
    playerSeekDue = false;
    video.currentTime = from;
  };
  const stop = () => {
    if (heldRate !== null && video.playbackRate === 0) video.playbackRate = heldRate;
    heldRate = null;
    hls.off(engine.Events.FRAG_BUFFERED, onBuffered);
    hls.off(engine.Events.ERROR, onError);
    video.removeEventListener("loadedmetadata", undoPlayerSeek);
    video.removeEventListener("seeking", undoPlayerSeek, true);
  };
  const tooLate = (segmentStart: number, why: string) => {
    stop();
    // Nothing earlier than the first segment: whatever hls.js makes of it is the best there is.
    if (from <= 0) return;
    const earlier = Math.max(0, Math.min(segmentStart, from) - STEP_BACK_SECONDS);
    timer = window.setTimeout(() => onTooLate(earlier, why), 0);
  };

  const onBuffered: HlsListeners[Events.FRAG_BUFFERED] = (_event, data) => {
    if (data.frag.type !== "main") return;
    undoPlayerSeek();
    // Moved by hand while starting: hls.js follows a seek by itself.
    if (video.currentTime > 0 && Math.abs(video.currentTime - placedAt) > 1) {
      stop();
      return;
    }
    const range = rangeFrom(video.buffered, from);
    if (!range) {
      // fMP4 is handed over unread, so a segment without a keyframe counts as buffered with nothing to
      // show for it. With the sound in a playlist of its own, nothing plays until that is there too.
      const soundApart = hls.audioTracks.some((track) => track.url);
      if (!pictureStarted && !soundApart && data.frag.end > from) tooLate(data.frag.start, "nothing to show in the segment");
      return;
    }
    if (range.start > target + START_TOLERANCE_SECONDS) {
      tooLate(data.frag.start, `the picture begins at ${range.start.toFixed(1)}s`);
      return;
    }
    pictureStarted = true;
    if (range.end > target) {
      stop();
      if (!firstTry) video.currentTime = Math.max(target, range.start);
      return;
    }
    // Stands still on the keyframe's picture while the segments up to the position load.
    if (heldRate === null && video.playbackRate > 0) {
      heldRate = video.playbackRate;
      video.playbackRate = 0;
    }
    if (video.currentTime < range.start) {
      placedAt = range.start;
      video.currentTime = range.start;
    }
  };
  const onError: HlsListeners[Events.ERROR] = (_event, data) => {
    if (pictureStarted || data.fatal || data.details !== engine.ErrorDetails.FRAG_PARSING_ERROR || data.frag?.type !== "main") return;
    tooLate(data.frag.start, "no keyframe in the segment");
  };

  hls.on(engine.Events.FRAG_BUFFERED, onBuffered);
  hls.on(engine.Events.ERROR, onError);
  if (!firstTry) {
    video.addEventListener("loadedmetadata", undoPlayerSeek);
    video.addEventListener("seeking", undoPlayerSeek, true);
  }
  return () => {
    stop();
    if (timer !== null) window.clearTimeout(timer);
  };
}
