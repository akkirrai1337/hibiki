// Mid-playback health watch for the <video> element. The load-time trace (VideoPlayer's `trace`)
// explains why a stream is slow to START; this explains why it freezes or stutters once running:
// the main thread was blocked, the picture stopped advancing, the buffer ran dry, frames dropped.
// Everything is written to the `player:health` log scope with the current playback position, so a
// freeze in an exported log reads as "blocked 900ms at 12:31" instead of an unexplained gap.

export type HealthWrite = (level: "info" | "warn", message: string) => void;

const TICK_MS = 500;
/** A tick that fires this much later than scheduled means something held the main thread. */
const LAG_WARN_MS = 250;
/** currentTime unchanged for this long while the element claims to be playing is a freeze. */
const FROZEN_AFTER_MS = 1200;
const BUFFER_LOW_S = 1.5;
const BUFFER_OK_S = 3;
const DROPPED_WARN = 10;
const SUMMARY_EVERY_MS = 30_000;

function bufferAhead(video: HTMLVideoElement): number | null {
  try {
    const t = video.currentTime;
    for (let i = 0; i < video.buffered.length; i += 1) {
      if (t >= video.buffered.start(i) - 0.05 && t <= video.buffered.end(i)) return video.buffered.end(i) - t;
    }
  } catch { /* ranges can be invalid while a MediaSource is being swapped */ }
  return null;
}

function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export function startPlaybackHealthMonitor(video: HTMLVideoElement, write: HealthWrite): () => void {
  let lastTick = performance.now();
  let lastTime = video.currentTime;
  let lastAdvanceAt = lastTick;
  let frozenSince: number | null = null;
  let bufferLow = false;
  let lastDropped = 0;
  let lastTotal = 0;
  let lastSummaryAt = lastTick;

  const at = () => `at ${clock(video.currentTime)}`;
  const isActive = () => !video.paused && !video.seeking && !video.ended && !document.hidden;

  const tick = () => {
    const now = performance.now();
    const lag = now - lastTick - TICK_MS;
    lastTick = now;

    if (document.hidden) {
      // Timers are throttled in a hidden window: lag and "not advancing" would be false alarms.
      lastTime = video.currentTime;
      lastAdvanceAt = now;
      frozenSince = null;
      return;
    }
    if (lag > LAG_WARN_MS) write("warn", `main thread blocked ~${Math.round(lag)}ms ${at()}`);

    if (!isActive()) {
      lastTime = video.currentTime;
      lastAdvanceAt = now;
      if (frozenSince !== null) {
        write("info", `playback no longer frozen (paused/seeking) ${at()}`);
        frozenSince = null;
      }
      return;
    }

    if (video.currentTime !== lastTime) {
      if (frozenSince !== null) {
        write("warn", `playback advancing again ${at()} after ${Math.round(now - frozenSince)}ms frozen`);
        frozenSince = null;
      }
      lastTime = video.currentTime;
      lastAdvanceAt = now;
    } else if (frozenSince === null && now - lastAdvanceAt >= FROZEN_AFTER_MS) {
      frozenSince = lastAdvanceAt;
      const ahead = bufferAhead(video);
      write("warn", `playback not advancing for ${Math.round(now - lastAdvanceAt)}ms ${at()}; readyState=${video.readyState} networkState=${video.networkState} bufferAhead=${ahead === null ? "none" : `${ahead.toFixed(1)}s`}`);
    }

    const ahead = bufferAhead(video);
    if (ahead !== null) {
      if (!bufferLow && ahead < BUFFER_LOW_S) {
        bufferLow = true;
        write("warn", `buffer low: ${ahead.toFixed(2)}s ahead ${at()}`);
      } else if (bufferLow && ahead > BUFFER_OK_S) {
        bufferLow = false;
        write("info", `buffer recovered: ${ahead.toFixed(1)}s ahead ${at()}`);
      }
    }

    const quality = typeof video.getVideoPlaybackQuality === "function" ? video.getVideoPlaybackQuality() : null;
    if (quality) {
      const dropped = quality.droppedVideoFrames - lastDropped;
      if (dropped >= DROPPED_WARN) {
        write("warn", `dropped ${dropped} of ${quality.totalVideoFrames - lastTotal} frames in the last tick ${at()} (total dropped ${quality.droppedVideoFrames}/${quality.totalVideoFrames})`);
      }
      lastDropped = quality.droppedVideoFrames;
      lastTotal = quality.totalVideoFrames;
    }

    if (now - lastSummaryAt >= SUMMARY_EVERY_MS) {
      lastSummaryAt = now;
      write("info", `playing ${at()}: bufferAhead=${ahead === null ? "none" : `${ahead.toFixed(1)}s`} rate=${video.playbackRate} dropped=${quality ? `${quality.droppedVideoFrames}/${quality.totalVideoFrames}` : "n/a"} ${video.videoWidth}x${video.videoHeight}`);
    }
  };

  const onRateChange = () => write("info", `playbackRate -> ${video.playbackRate} ${at()}`);
  video.addEventListener("ratechange", onRateChange);
  const timer = window.setInterval(tick, TICK_MS);
  return () => {
    window.clearInterval(timer);
    video.removeEventListener("ratechange", onRateChange);
  };
}
