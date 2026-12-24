// What the app's main process (player.ts) and mpv's own (host.ts) say to each other.
import type { NativePlayerEvent } from "@shared/nativePlayer";

/** An event without the number of the load it belongs to, whichever kind it is. */
type WithoutLoad<T> = T extends unknown ? Omit<T, "load"> : never;
export type NativeEventBody = WithoutLoad<NativePlayerEvent>;

export interface HostStart {
  type: "start";
  /** hibiki_mpv.node and libmpv-2.dll */
  module: string;
  library: string;
  /** Process of the page, and the graphics card it is drawn on (0: not known). */
  page: number;
  vendor: number;
  device: number;
}

export interface HostPlay {
  type: "play";
  load: number;
  address: string;
  audioAddress: string | null;
  /** How much earlier than the wanted place a seek sets out, in seconds; 0 for a stream that is no HLS. */
  early: number;
  start: number;
  paused: boolean;
  speed: number;
  volume: number;
  muted: boolean;
  bufferSeconds: number;
  stableVolume: boolean;
}

export type HostRequest =
  /** Comes with the port the pictures go out by. */
  | HostStart
  | HostPlay
  | { type: "stop" }
  | { type: "quit" }
  | { type: "paused"; value: boolean }
  /** `turn` numbers the seeks; answered by "wanted" where the place has to be loaded. */
  | { type: "seek"; position: number; turn: number }
  /** The answer to "wanted": the place is on its way, to be read from `early` seconds before it. */
  | { type: "go"; position: number; early: number }
  /** The same for the place a stream starts at. */
  | { type: "early"; value: number }
  | { type: "speed"; value: number }
  | { type: "volume"; value: number; muted: boolean }
  | { type: "stableVolume"; value: boolean }
  | { type: "buffer"; seconds: number; hold: boolean }
  | { type: "audioTrack"; id: number }
  | { type: "statistics"; id: number };

export interface HostStatistics { dropped: number; shown: number; decoder: string; codec: string }

export type HostAnswer =
  | { type: "event"; event: NativePlayerEvent }
  | { type: "failed"; reason: string }
  /** A seek to what mpv does not hold: it stands still until "go". */
  | { type: "wanted"; turn: number; position: number }
  | { type: "statistics"; id: number; value: HostStatistics };

/** A picture on its way to the page, which answers with `{ release: slot }` when it is done with it. */
export interface FrameMessage { slot: number; width: number; height: number; handle: Uint8Array }
