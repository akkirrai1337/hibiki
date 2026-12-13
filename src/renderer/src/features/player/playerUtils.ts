// Small pure helpers of the player (formatting, labels, one log line) - no state, no rendering.
import type { VideoSegment } from "@shared/types";
import { log } from "@/lib/log";

export function playbackUrlLabel(raw: string): string {
  try {
    const url = new URL(raw);
    const tail = url.pathname.split("/").filter(Boolean).slice(-2).map((part) =>
      part.length > 24 ? `${part.slice(0, 8)}…` : part,
    ).join("/");
    return `${url.host}/${tail || "…"}${url.search ? "?…" : ""}`;
  } catch {
    return raw.slice(0, 48);
  }
}

export function logPlayRequestFailure(origin: string, error: unknown): void {
  const name = error instanceof DOMException ? error.name : "unknown";
  const message = error instanceof Error ? error.message : String(error);
  const write = name === "AbortError" ? log.debug : log.warn;
  write("player:video", `video.play() rejected from ${origin}: ${name}: ${message}`);
}

export function segmentKey(segment: VideoSegment): string {
  return `${segment.type}-${segment.startMs}`;
}

export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  const ss = String(s).padStart(2, "0");
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${ss}`;
  return `${m}:${ss}`;
}

/** The picture-in-picture window's button names, in the app's language. */
export function pipLabels(t: (key: string) => string) {
  return {
    previous: t("watch.player.previousEpisode"),
    next: t("watch.player.nextEpisode"),
    play: t("watch.player.play"),
    pause: t("watch.player.pause"),
    audioOnly: t("watch.player.audioOnly"),
  };
}

/** Keeps a click on a control from reaching the player behind it (which would toggle play). */
export const stop = (e: { stopPropagation(): void }) => e.stopPropagation();
