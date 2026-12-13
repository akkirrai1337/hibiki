// What the stream sources (hls.js, dash.js) share with the player that starts them.
import type { RefObject } from "react";
import type Hls from "hls.js";
import type { PlayerLink } from "@shared/types";
import type { LoadActivity } from "@/lib/loadActivity";
import type { createStreamRebase } from "@/lib/streamRebase";
import type { HlsAudioState, PendingSourceSwitch } from "../types";

/** What a source gives back so the player can tear it down: stop its timers first, destroy the engine after. */
export interface StreamHandle {
  stopTimers(): void;
  destroy(): void;
}

export interface SourceContext {
  video: HTMLVideoElement;
  link: PlayerLink;
  /** The stream's address, `//host` already made `https://host`. */
  streamUrl: string;
  /** The playback session the main process injects this stream's request headers under. */
  sessionId: string;
  /** Writes a line of this stream's load trace (`[pN +ms] ...`). */
  trace: (message: string, ...details: unknown[]) => void;
  traceId: string;
  traceStartedAt: number;
  /** When this stream's setup began (performance.now()), for the "ready in Nms" lines. */
  setupStartedAt: number;
  /** True once the player moved on from this stream: every async step checks it before going on. */
  isCancelled: () => boolean;
  /** Hands the player what it needs to tear this source down. Called as soon as there is something to tear down. */
  register: (handle: StreamHandle) => void;
  reportPlaybackFailure: (failedLink: PlayerLink, reason: string) => boolean;
  setPlaybackError: (error: string | null) => void;
  elementOwnsSourceRef: RefObject<boolean>;
}

export interface HlsSourceContext extends SourceContext {
  /** A separate audio playlist for a video-only variant, or null. */
  audioUrl: string | null;
  loadActivity: LoadActivity;
  rebase: ReturnType<typeof createStreamRebase>;
  setHlsAudio: (update: HlsAudioState | null | ((current: HlsAudioState | null) => HlsAudioState | null)) => void;
  hlsInstanceRef: RefObject<Hls | null>;
  pendingSourceSwitchRef: RefObject<PendingSourceSwitch | null>;
  retryPositionMsRef: RefObject<number | null>;
  startPositionMsRef: RefObject<number | undefined>;
  preferredAudioTrackRef: RefObject<string | null | undefined>;
  refreshStreamRef: RefObject<((link: PlayerLink) => Promise<PlayerLink | null>) | undefined>;
}
