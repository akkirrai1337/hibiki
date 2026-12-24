// The native player (mpv: android/.../HibikiMpvPlugin.kt on the phone, main/mpv on Windows) as the page's
// player drives it.
// Everything it says comes as events numbered with the load they belong to.

export interface NativeAudioTrack {
  id: number;
  title?: string | null;
  lang?: string | null;
  selected: boolean;
}

export type NativePlayerEvent = { load: number } & (
  | { type: "loaded"; duration: number; audioTracks: NativeAudioTrack[] }
  | { type: "duration"; duration: number }
  | { type: "size"; width: number; height: number }
  | { type: "time"; position: number; buffered: number }
  /** The picture is there: after the start and after every seek. */
  | { type: "restart"; position: number }
  | { type: "buffering"; value: boolean }
  | { type: "ended"; position: number }
  /** Paused by the system (a call, headphones pulled out), and let go on by it. */
  | { type: "paused" }
  | { type: "resumed" }
  /** `engine`: mpv itself is not to be had here. */
  | { type: "error"; reason: string; engine?: boolean }
  /** Bytes of the stream that arrived; `ms` is 0 where the time says nothing of the line's speed. */
  | { type: "received"; url: string; bytes: number; ms: number; cached: boolean }
  /** The server refused a request (`status`, 0: never got through), which now waits for renew(). */
  | { type: "refused"; status: number; reason: string; playlist: boolean }
  /** The heights a stream comes in, where there are several, and the one that plays (Windows only). */
  | { type: "renditions"; heights: number[]; height: number }
  | { type: "log"; message: string }
);

export interface NativePlayerLoad {
  load: number;
  /** Session from player.registerHeaders. */
  session: string;
  url: string;
  hls: boolean;
  audioUrl?: string;
  /** Tallest rendition of a stream that has several; 0 for no limit. */
  maxHeight: number;
  start: number;
  paused: boolean;
  speed: number;
  volume: number;
  muted: boolean;
  bufferSeconds: number;
  stableVolume: boolean;
}

/** `part`: which part of the whole picture is on screen - left, top, width, height, as fractions of it. */
export interface NativeFrame {
  width?: number;
  height?: number;
  part?: number[];
  dataUrl?: string;
  /** Base64, one byte per pixel. */
  luma?: string;
}

/** HTMLVideoElement, where there is a page; this file is read by the main process too. */
export type PageVideo = typeof globalThis extends { HTMLVideoElement: { prototype: infer Video } } ? Video : never;

export interface NativePlayer {
  /** Only where the picture comes into the page (Windows): shows it in `video` until the returned function
   * is called. The phone's is drawn behind the page instead. */
  attach?(video: PageVideo): () => void;
  load(options: NativePlayerLoad): Promise<void>;
  stop(options: { load: number }): Promise<void>;
  setPaused(options: { value: boolean }): Promise<void>;
  seek(options: { position: number }): Promise<void>;
  setSpeed(options: { value: number }): Promise<void>;
  setVolume(options: { value: number; muted: boolean }): Promise<void>;
  setStableVolume(options: { value: boolean }): Promise<void>;
  /** `hold`: nothing more is read ahead. */
  setBuffer(options: { seconds: number; hold: boolean }): Promise<void>;
  setAudioTrack(options: { id: number }): Promise<void>;
  /** The picture filling the screen, `scale` times that; pans in widths and heights of the scaled picture. */
  setView(options: { fill: boolean; scale: number; panX: number; panY: number }): Promise<void>;
  renew(options: { load: number; from: string; to: string }): Promise<void>;
  statistics(): Promise<{ dropped?: number; shown?: number; decoder?: string; codec?: string }>;
  capture(options: { width: number; luma?: boolean }): Promise<NativeFrame>;
  preload(options: { session: string; urls: string[] }): Promise<{ bytes: number }>;
  cacheSize(): Promise<{ bytes: number }>;
  clearCache(): Promise<void>;
  onEvent(callback: (event: NativePlayerEvent) => void): () => void;
}
