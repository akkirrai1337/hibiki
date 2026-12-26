// Types shared by the player and its menus.

// One entry in the subtitle picker, and what actually backs a rendered <track> - `url` is always
// already a playable WebVTT source (a source's own .vtt passed through as-is, or an SRT/ASS
// conversion's blob URL, see lib/subtitles.ts), never the raw source/file URL.
export interface SubtitleOption {
  id: string;
  url: string;
  label: string;
  language?: string;
}

/** A deliberate switch to another stream (player / quality / dub): where to resume, and whether it was playing. */
export interface PendingSourceSwitch {
  /** The stream it left (streamPolicy.streamKey). */
  from: string | null;
  position: number;
  resume: boolean;
}

/** The log trace of the stream being loaded: its id, a writer prefixing lines with it, and a snapshot of the element. */
export interface PlaybackTrace {
  id: string;
  write: (message: string, ...details: unknown[]) => void;
  snapshot?: () => unknown;
}

/** Audio tracks inside one HLS stream (dubs): their labels and the one playing. */
export interface HlsAudioState {
  labels: string[];
  selected: number;
  /** Switches to one of them where it is not hls.js that plays (the phone's mpv). */
  pick?: (index: number) => void;
}
