// What the loopback server (streamServer.ts) does to an HLS playlist before mpv reads it: every address
// becomes one of the server's own, and of a master playlist's renditions only the one to play is left -
// mpv never changes it by itself, and would otherwise read the playlist of each before it starts.
// The same as the phone's mpv/Playlists.kt.

export type PlaylistTarget = "playlist" | "segment";

/** What the server can fetch itself: the network, or a downloaded episode's file. */
const LOADABLE = /^(https?|hibiki-download):/i;

const trimStart = (text: string) => text.replace(/^[\uFEFF\s]+/, "");

export function isPlaylist(text: string): boolean {
  return trimStart(text).startsWith("#EXTM3U");
}

/** @param maxHeight the tallest rendition wanted, 0 for no limit */
export function rewritePlaylist(text: string, base: string, maxHeight: number, address: (url: string, kind: PlaylistTarget) => string): string {
  const lines = trimStart(text).split("\n").map((line) => line.trim());
  const master = lines.some((line) => line.startsWith("#EXT-X-STREAM-INF"));
  const kept = master ? keepOneVariant(lines, maxHeight) : lines;
  return kept.map((line) => {
    if (!line) return line;
    if (!line.startsWith("#")) return address(absolute(base, line), master ? "playlist" : "segment");
    return line.replace(/URI="([^"]*)"/g, (whole, uri: string) => {
      const target = absolute(base, uri);
      // A key of a DRM scheme (skd://...) is not an address to load.
      if (!LOADABLE.test(target)) return whole;
      return `URI="${address(target, line.startsWith("#EXT-X-MEDIA:") ? "playlist" : "segment")}"`;
    });
  }).join("\n");
}

export interface Segment { url: string; start: number; end: number }

/** The segments of a media playlist in time; none of a master, nor where they are parts of one file. */
export function playlistSegments(text: string, base: string): Segment[] {
  if (/#EXT-X-(STREAM-INF|BYTERANGE)/.test(text)) return [];
  const segments: Segment[] = [];
  let time = 0;
  let length = 0;
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (line.startsWith("#EXTINF:")) length = Number.parseFloat(line.slice(8)) || 0;
    else if (line && !line.startsWith("#")) {
      segments.push({ url: absolute(base, line), start: time, end: time + length });
      time += length;
      length = 0;
    }
  }
  return segments;
}

/** The one file a playlist consists of, when that file plays without it. */
export function onlyFile(text: string): string | null {
  if (/#EXT-X-(KEY|MAP|MEDIA|STREAM-INF)/.test(text)) return null;
  const files = new Set(text.split("\n").map((line) => line.trim()).filter((line) => line && !line.startsWith("#")));
  const [file] = files;
  return files.size === 1 && LOADABLE.test(file) ? file : null;
}

function attribute(line: string, name: string): string | null {
  const match = new RegExp(`(?:^|[:,])${name}=(?:"([^"]*)"|([^,]*))`).exec(line);
  return match ? (match[1] || match[2] || "") : null;
}

interface Variant { info: string; uri: string; height: number; bandwidth: number; codecRank: number; soundOnly: boolean }

function variant(info: string, uri: string): Variant {
  const height = Number.parseInt(attribute(info, "RESOLUTION")?.split("x")[1] ?? "", 10) || 0;
  const codecs = attribute(info, "CODECS") ?? "";
  return {
    info, uri, height,
    bandwidth: Number.parseInt(attribute(info, "BANDWIDTH") ?? "", 10) || 0,
    // HEVC over H.264 at the same height, for fewer bytes; AV1 and the rest last - fewer cards decode them.
    codecRank: /hvc1|hev1/.test(codecs) ? 2 : !codecs || codecs.includes("avc") ? 1 : 0,
    soundOnly: height === 0 && codecs !== "" && !/avc|hvc1|hev1|av01|vp0?9/.test(codecs),
  };
}

function pickVariant(variants: Variant[], maxHeight: number): Variant | undefined {
  const withPicture = variants.filter((item) => !item.soundOnly);
  const pictures = (withPicture.length ? withPicture : [...variants])
    .sort((a, b) => a.height - b.height || a.codecRank - b.codecRank || a.bandwidth - b.bandwidth);
  const allowed = pictures.filter((item) => maxHeight <= 0 || (item.height > 0 && item.height <= maxHeight));
  // Every one taller than the limit: the lowest, as with separate quality links.
  return allowed.at(-1) ?? pictures[0];
}

/** The heights a master playlist offers and the one rewritePlaylist leaves of them; null for any other. */
export function heightsOf(text: string, maxHeight: number): { heights: number[]; height: number } | null {
  const variants = [...text.matchAll(/^#EXT-X-STREAM-INF.*/gm)].map(([info]) => variant(info.trim(), ""));
  const height = pickVariant(variants, maxHeight)?.height;
  return height ? { heights: [...new Set(variants.map((item) => item.height).filter((item) => item > 0))], height } : null;
}

function keepOneVariant(lines: string[], maxHeight: number): string[] {
  const variants: Variant[] = [];
  const rest: string[] = [];
  let info: string | null = null;
  for (const line of lines) {
    if (line.startsWith("#EXT-X-STREAM-INF")) info = line;
    else if (line.startsWith("#EXT-X-I-FRAME-STREAM-INF")) continue;
    else if (line && !line.startsWith("#") && info !== null) {
      variants.push(variant(info, line));
      info = null;
    } else rest.push(line);
  }
  const pick = pickVariant(variants, maxHeight);
  if (!pick) return lines;
  const sound = attribute(pick.info, "AUDIO");
  // Subtitles are the app's own; another group's sound belongs to a rendition that is gone.
  const header = rest.filter((line) => !line.startsWith("#EXT-X-MEDIA:") || (line.includes("TYPE=AUDIO") && attribute(line, "GROUP-ID") === sound));
  return [...header, pick.info, pick.uri, ""];
}

function absolute(base: string, target: string): string {
  if (/^[a-z][a-z0-9+.-]*:/i.test(target)) return target;
  try {
    return new URL(target, base).toString();
  } catch {
    return target;
  }
}

/** Up to the last slash of the address's path. */
export function directoryOf(url: string): string {
  const path = url.replace(/[?#].*$/, "");
  return path.slice(0, path.lastIndexOf("/") + 1);
}
