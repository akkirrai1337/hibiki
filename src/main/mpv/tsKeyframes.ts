// Where the first picture that needs none before it stands in an MPEG-TS segment. HLS promises no such
// picture at the start of one, so a seek that does not know has to set out a whole segment early
// (streamServer.ts, prepare).

const PACKET = 188;
/** Of one picture: what comes before its first slice is far less. */
const HEAD_BYTES = 4096;

/** Reads a segment as it arrives. */
export class FirstKeyframe {
  private rest = Buffer.alloc(0);
  private videoPid = -1;
  private first: number | null = null;
  private time = 0;
  private head: Buffer[] = [];
  private headBytes = 0;
  private hevc: boolean | null = null;

  /** Seconds from the segment's first picture to the last one read. */
  get reached(): number { return this.first === null ? 0 : this.time - this.first; }

  /** Seconds from the segment's first picture to the keyframe; null: cannot be told, undefined: not come yet. */
  push(chunk: Uint8Array): number | null | undefined {
    const data = this.rest.length ? Buffer.concat([this.rest, chunk]) : Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);
    let at = 0;
    for (; at + PACKET <= data.length; at += PACKET) {
      if (data[at] !== 0x47) return null;
      const found = this.packet(data.subarray(at, at + PACKET));
      if (found !== undefined) return found;
    }
    this.rest = Buffer.from(data.subarray(at));
    return undefined;
  }

  private packet(packet: Buffer): number | null | undefined {
    if (!(packet[3] & 0x10)) return undefined;
    const pid = ((packet[1] & 0x1f) << 8) | packet[2];
    let from = packet[3] & 0x20 ? 5 + packet[4] : 4;
    const starts = (packet[1] & 0x40) !== 0 && from + 14 <= PACKET && packet.readUIntBE(from, 3) === 1 && (packet[from + 3] & 0xf0) === 0xe0;
    if (starts && (this.videoPid < 0 || pid === this.videoPid)) {
      this.videoPid = pid;
      // Without a time of its own the picture cannot be placed.
      if (!(packet[from + 7] & 0x80)) return null;
      const t = packet.subarray(from + 9);
      this.time = (((t[0] >> 1) & 7) * 2 ** 30 + (t[1] << 22) + ((t[2] >> 1) << 15) + (t[3] << 7) + (t[4] >> 1)) / 90_000;
      this.first ??= this.time;
      this.head = [];
      this.headBytes = 0;
      from += 9 + packet[from + 8];
    } else if (pid !== this.videoPid || this.headBytes >= HEAD_BYTES) return undefined;
    if (from >= PACKET) return undefined;
    this.head.push(packet.subarray(from));
    this.headBytes += PACKET - from;
    const key = this.isKeyframe(Buffer.concat(this.head));
    if (key === undefined) return undefined;
    this.headBytes = HEAD_BYTES;
    if (!key) return undefined;
    const offset = this.time - this.first!;
    return offset >= 0 && offset < 60 ? offset : null;
  }

  /** By the picture's first slice; undefined while it has not come. */
  private isKeyframe(head: Buffer): boolean | undefined {
    for (let at = head.indexOf("\0\0\u0001", 0, "latin1"); at >= 0 && at + 3 < head.length; at = head.indexOf("\0\0\u0001", at + 3, "latin1")) {
      const byte = head[at + 3];
      // The first unit is the access unit delimiter: 0x09 (or with other high bits) in H.264, 0x46 in HEVC.
      this.hevc ??= byte === 0x46 || byte === 0x40;
      const type = this.hevc ? (byte >> 1) & 0x3f : byte & 0x1f;
      if (this.hevc ? type < 32 : type >= 1 && type <= 5) return this.hevc ? type >= 16 && type <= 21 : type === 5;
    }
    return undefined;
  }
}
