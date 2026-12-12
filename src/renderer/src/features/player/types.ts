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
