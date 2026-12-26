// Where a downloaded episode's one big file can be cut into pieces. A download is the stream's
// segments appended to each other (core/api/downloads.ts), and as a single "segment" hls.js read the
// whole file into memory before the first frame: seconds of waiting and over a gigabyte for a 590 MB
// episode. The joins are still in the file; a few of them, about SEGMENT_SECONDS apart, are found
// here by reading a little at each place, and the player then loads the file piece by piece.
//
// Anything unexpected - no byte ranges, no recognisable joins, times that don't add up - answers
// null, and the file plays as one piece, as before.

export interface LocalSegment {
  offset: number;
  length: number;
  durationSeconds: number;
}

/** A place a piece may start, with the time of its first picture. */
interface Cut {
  offset: number;
  seconds: number;
}

const SEGMENT_SECONDS = 20;
const WINDOW_BYTES = 512 * 1024;
/** How far past the wanted place a join is looked for; none there and that cut is left out. */
const MAX_SEARCH_BYTES = 12 * 1024 * 1024;
const PARALLEL_READS = 6;
/** A piece longer than this means the times read are not the episode's (an ad's clock, a reset). */
const MAX_PIECE_SECONDS = 180;

const PACKET = 188;
const PTS_WRAP_SECONDS = 2 ** 33 / 90_000;

type ReadRange = (offset: number, length: number) => Promise<Uint8Array>;

class NoRanges extends Error {}

async function openRanges(url: string): Promise<{ size: number; read: ReadRange }> {
  const request = async (offset: number, length: number) => {
    const controller = new AbortController();
    const response = await fetch(url, { headers: { Range: `bytes=${offset}-${offset + length - 1}` }, signal: controller.signal });
    const range = /bytes (\d+)-(\d+)\/(\d+)/.exec(response.headers.get("Content-Range") ?? "");
    if (response.status !== 206 || !range || Number(range[1]) !== offset) {
      // Before reading the body: a host that ignores the range would send the whole file.
      controller.abort();
      throw new NoRanges("no byte ranges");
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.length !== Number(range[2]) - offset + 1) throw new NoRanges("a range of the wrong length");
    return { bytes, size: Number(range[3]) };
  };
  const { size } = await request(0, 1);
  return { size, read: async (offset, length) => (await request(offset, Math.min(length, size - offset))).bytes };
}

const pidOf = (bytes: Uint8Array, packet: number) => ((bytes[packet + 1] & 0x1f) << 8) | bytes[packet + 2];
const startsUnit = (bytes: Uint8Array, packet: number) => (bytes[packet + 1] & 0x40) !== 0;

/** The time of the video PES starting in this packet, or null when none does. */
function videoPts(bytes: Uint8Array, packet: number): number | null {
  if (!startsUnit(bytes, packet)) return null;
  const adaptation = (bytes[packet + 3] >> 4) & 3;
  if ((adaptation & 1) === 0) return null;
  const pes = packet + 4 + (adaptation === 3 ? 1 + bytes[packet + 4] : 0);
  if (pes + 14 > packet + PACKET) return null;
  if (bytes[pes] !== 0 || bytes[pes + 1] !== 0 || bytes[pes + 2] !== 1 || (bytes[pes + 3] & 0xf0) !== 0xe0 || (bytes[pes + 7] & 0x80) === 0) return null;
  const p = pes + 9;
  const ticks = (bytes[p] & 0x0e) * 2 ** 29 + (bytes[p + 1] << 22) + ((bytes[p + 2] & 0xfe) << 14) + (bytes[p + 3] << 7) + (bytes[p + 4] >> 1);
  return ticks / 90_000;
}

/** Whether the picture starting in this packet can be decoded on its own: the muxer says so, or it
 * is H.264 and reads as one. */
function isKeyPicture(bytes: Uint8Array, packet: number): boolean {
  // The muxer's own mark, in the adaptation field.
  if ((bytes[packet + 3] & 0x20) !== 0 && bytes[packet + 4] > 0 && (bytes[packet + 5] & 0x40) !== 0) return true;
  for (let i = packet + 4; i + 3 < packet + PACKET; i += 1) {
    if (bytes[i] !== 0 || bytes[i + 1] !== 0 || bytes[i + 2] !== 1) continue;
    // H.264: an IDR slice or the parameter sets in front of it.
    if ((bytes[i + 3] & 0x80) === 0 && [5, 7].includes(bytes[i + 3] & 0x1f)) return true;
  }
  return false;
}

/**
 * The first join in a window of MPEG-TS: the program tables with a key picture as the next video
 * after them, which is how every HLS segment starts. Null when the window holds none.
 */
export function findTsCut(bytes: Uint8Array, windowOffset: number): Cut | null {
  let packet = 0;
  const inSync = (at: number) => [0, 1, 2, 3].every((n) => at + n * PACKET >= bytes.length || bytes[at + n * PACKET] === 0x47);
  let tables = -1;
  while (packet + PACKET <= bytes.length) {
    if (bytes[packet] !== 0x47 || !inSync(packet)) {
      packet += 1;
      tables = -1;
      continue;
    }
    if (pidOf(bytes, packet) === 0 && startsUnit(bytes, packet)) tables = packet;
    else if (tables >= 0) {
      const seconds = videoPts(bytes, packet);
      if (seconds !== null) {
        if (isKeyPicture(bytes, packet)) return { offset: windowOffset + tables, seconds };
        tables = -1;
      }
    }
    packet += PACKET;
  }
  return null;
}

/** The first join at or after `from`, read window by window. */
async function searchCut(read: ReadRange, size: number, from: number): Promise<Cut | null> {
  // Windows overlap, so a join across the end of one is whole in the next.
  const step = WINDOW_BYTES - 64 * PACKET;
  for (let offset = from; offset < size && offset < from + MAX_SEARCH_BYTES; offset += step) {
    const cut = findTsCut(await read(offset, WINDOW_BYTES), offset);
    if (cut) return cut;
  }
  return null;
}

/** Cuts in file order into pieces covering the whole file, or null when their times don't add up. */
export function segmentsFromCuts(cuts: Cut[], size: number, durationSeconds: number): LocalSegment[] | null {
  if (cuts.length < 2) return null;
  const segments: LocalSegment[] = [];
  let elapsed = 0;
  for (let i = 0; i < cuts.length; i += 1) {
    const next = cuts[i + 1];
    let duration = next ? next.seconds - cuts[i].seconds : durationSeconds - elapsed;
    // The 33-bit clock of MPEG-TS starts over after 26.5 hours, wherever the stream began.
    if (next && duration < -PTS_WRAP_SECONDS / 2) duration += PTS_WRAP_SECONDS;
    if (!(duration > 0) || duration > MAX_PIECE_SECONDS) return null;
    elapsed += duration;
    segments.push({ offset: cuts[i].offset, length: (next?.offset ?? size) - cuts[i].offset, durationSeconds: duration });
  }
  return segments;
}

/** The pieces a downloaded MPEG-TS file can be played in, or null to play it whole. */
export async function findLocalSegments(url: string, durationMs: number): Promise<LocalSegment[] | null> {
  const durationSeconds = durationMs / 1000;
  const count = Math.floor(durationSeconds / SEGMENT_SECONDS);
  if (count < 2) return null;
  const { size, read } = await openRanges(url);
  const wanted = Array.from({ length: count }, (_, i) => Math.floor((size / count) * i));
  const found: (Cut | null)[] = Array.from({ length: count }, () => null);
  let next = 0;
  await Promise.all(Array.from({ length: PARALLEL_READS }, async () => {
    while (next < count) {
      const index = next++;
      found[index] = await searchCut(read, size, wanted[index]);
    }
  }));
  // The file's own start: a packet or two (a service table) may stand before the program tables.
  if (!found[0] || found[0].offset > 16 * PACKET) return null;
  found[0] = { ...found[0], offset: 0 };
  const cuts = found.filter((cut) => cut !== null).filter((cut, i, all) => i === 0 || cut.offset > all[i - 1].offset);
  return segmentsFromCuts(cuts, size, durationSeconds);
}
