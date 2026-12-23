// A downloaded fMP4 episode is its init segment and one file of all the fragments, played by a playlist
// with that file as its only segment - in which ffmpeg finds a place only by reading up to it. The
// fragments are found again by their headers and listed as byte ranges, so that it can go straight there.
// The same as the phone's mpv/Fragments.kt.
import fs, { type FileHandle } from "node:fs/promises";

/** A piece of the list is made of fragments up to this long. */
const PIECE_SECONDS = 4;
const MOST_BOXES = 200_000;

interface Box { type: string; body: number; end: number }

async function read(file: FileHandle, at: number, length: number): Promise<Buffer> {
  const buffer = Buffer.alloc(length);
  const { bytesRead } = await file.read(buffer, 0, length, at);
  return buffer.subarray(0, bytesRead);
}

async function* boxes(file: FileHandle, from: number, to: number): AsyncGenerator<Box> {
  let at = from;
  for (let count = 0; at + 8 <= to && count < MOST_BOXES; count++) {
    const head = await read(file, at, 16);
    if (head.length < 8) return;
    let size = head.readUInt32BE(0);
    let header = 8;
    if (size === 1) {
      if (head.length < 16) return;
      size = Number(head.readBigUInt64BE(8));
      header = 16;
    }
    const end = size === 0 ? to : at + size;
    if (end < at + header || end > to) return;
    yield { type: head.toString("latin1", 4, 8), body: at + header, end };
    at = end;
  }
}

async function child(file: FileHandle, parent: Box, type: string): Promise<Box | null> {
  for await (const box of boxes(file, parent.body, parent.end)) if (box.type === type) return box;
  return null;
}

/** Units of time per second of each track. */
async function timescales(file: FileHandle, length: number): Promise<Map<number, number>> {
  const scales = new Map<number, number>();
  const moov = await child(file, { type: "", body: 0, end: length }, "moov");
  if (!moov) return scales;
  for await (const track of boxes(file, moov.body, moov.end)) {
    if (track.type !== "trak") continue;
    const head = await child(file, track, "tkhd");
    const media = await child(file, track, "mdia");
    const mediaHead = media && (await child(file, media, "mdhd"));
    if (!head || !mediaHead) continue;
    const [a, b] = [await read(file, head.body, 24), await read(file, mediaHead.body, 24)];
    const [idAt, scaleAt] = [a[0] === 1 ? 20 : 12, b[0] === 1 ? 20 : 12];
    if (a.length < idAt + 4 || b.length < scaleAt + 4) continue;
    scales.set(a.readUInt32BE(idAt), b.readUInt32BE(scaleAt));
  }
  return scales;
}

/** Where each piece begins: byte and second. The track that begins the file sets the time. */
async function pieces(file: FileHandle, length: number, scales: Map<number, number>): Promise<Array<[number, number]>> {
  const found: Array<[number, number]> = [];
  let clock = 0;
  // What comes before a moof (styp, sidx) belongs to it.
  let begins = 0;
  for await (const box of boxes(file, 0, length)) {
    if (box.type === "mdat") begins = box.end;
    if (box.type !== "moof") continue;
    for await (const part of boxes(file, box.body, box.end)) {
      if (part.type !== "traf") continue;
      const head = await child(file, part, "tfhd");
      const time = await child(file, part, "tfdt");
      if (!head || !time) continue;
      const track = (await read(file, head.body + 4, 4)).readUInt32BE(0);
      clock ||= track;
      const scale = scales.get(track);
      if (track !== clock || !scale) continue;
      const stamp = await read(file, time.body, 12);
      const seconds = (stamp[0] === 1 ? Number(stamp.readBigUInt64BE(4)) : stamp.readUInt32BE(4)) / scale;
      const last = found.at(-1);
      // Times that run backwards are not one timeline: left as it was.
      if (last && seconds < last[1]) return [];
      if (!last || seconds - last[1] >= PIECE_SECONDS) found.push([begins, seconds]);
      break;
    }
  }
  return found;
}

/** `playlist` with its one segment listed in pieces, or null when it is not of that kind. */
export async function expandFragments(playlist: string, fileOf: (url: string) => Promise<string | null>): Promise<string | null> {
  const lines = playlist.split("\n").map((line) => line.trim()).filter(Boolean);
  const media = lines.filter((line) => !line.startsWith("#"));
  const maps = lines.filter((line) => line.startsWith("#EXT-X-MAP:") && !line.includes("BYTERANGE"));
  const total = Number.parseFloat(lines.find((line) => line.startsWith("#EXTINF:"))?.slice(8) ?? "");
  const initUrl = maps.length === 1 ? /URI="([^"]*)"/.exec(maps[0])?.[1] : undefined;
  if (media.length !== 1 || !initUrl || !Number.isFinite(total)) return null;
  const [initPath, mediaPath] = await Promise.all([fileOf(initUrl), fileOf(media[0])]);
  if (!initPath || !mediaPath) return null;
  const init = await fs.open(initPath, "r");
  let scales: Map<number, number>;
  try { scales = await timescales(init, (await init.stat()).size); } finally { await init.close(); }
  const file = await fs.open(mediaPath, "r");
  try {
    const length = (await file.stat()).size;
    const list = await pieces(file, length, scales);
    if (list.length < 2) return null;
    let text = `#EXTM3U\n#EXT-X-VERSION:7\n#EXT-X-TARGETDURATION:${Math.trunc(total) + 1}\n#EXT-X-PLAYLIST-TYPE:VOD\n${maps[0]}\n`;
    list.forEach(([at, second], index) => {
      const next = list[index + 1] as [number, number] | undefined;
      const seconds = Math.max(0.001, (next?.[1] ?? Math.max(total + list[0][1], second)) - second);
      text += `#EXTINF:${seconds.toFixed(5)},\n#EXT-X-BYTERANGE:${(next?.[0] ?? length) - at}@${at}\n${media[0]}\n`;
    });
    return `${text}#EXT-X-ENDLIST\n`;
  } finally {
    await file.close();
  }
}
