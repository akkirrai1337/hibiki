// mpv's way to the network: a server on 127.0.0.1 that fetches every playlist, segment and file of a
// stream as the page's own player would - the app's headers, proxy and DNS. mpv's networking knows none
// of those. The desktop's counterpart of the phone's mpv/MpvStreamServer.kt.
//
// It is also where a stream is kept alive. Asked for a segment that does not come, ffmpeg goes on to the
// next one, and a dead link turns into a race to the end of the episode. So a request is not given up on
// here: a broken download goes on from where it stopped, a server that does not answer is tried again, and
// one that refuses is reported (onRefused) while the request waits for a renewed link (renew) or for the
// stream to be closed.
//
// Each address carries a secret, so other programs on the computer cannot use the port.
import { randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import fs, { type FileHandle } from "node:fs/promises";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { expandFragments } from "./fragments";
import { directoryOf, heightsOf, isPlaylist, onlyFile, playlistSegments, rewritePlaylist, type Segment } from "./playlists";
import { FirstKeyframe } from "./tsKeyframes";
import { OBJECT_LIMIT_BYTES, SegmentCache } from "./segmentCache";

/** How far before the wanted place an HLS stream is read from where its keyframes are not known. */
export const EARLY_SECONDS = 9;
/** For one segment. */
const SLOW_MS = 1_000;
/** A line is not judged by less. */
const MEASURE_MS = 100;
/** A keyframe this close before the place may turn out to be after it. */
const KEYFRAME_MARGIN = 0.3;
/** Of one playlist, for one seek. */
const PREPARE_AT_MOST = 6;
const PLAYLIST = "p.m3u8";
const SEGMENT = "s";
const FILE = "f";
const MAX_PLAYLIST = 8 * 1024 * 1024;
const REPORT_EVERY = 256 * 1024;
/** No answer, or no more of one, for this long: the connection is dead. */
const STALLED_MS = 20_000;

export interface StreamEvents {
  /** `bytes` of the stream arrived over `ms`, which is 0 where the time says nothing of the line. */
  onReceived(stream: string, url: string, bytes: number, ms: number, cached: boolean): void;
  /** A stream that comes in several heights, and which of them mpv is given. */
  onRenditions(stream: string, heights: number[], height: number): void;
  /** How much before its starting place a stream just opened has to be read from. */
  onStart(stream: string, early: number): void;
  /** A request the server refused (`status`) or that never got through (0). It waits until renew or close. */
  onRefused(stream: string, url: string, status: number, reason: string, playlist: boolean): void;
}

export interface StreamServerOptions {
  cacheDirectory: string;
  fetch(url: string, init: { headers: Record<string, string>; signal: AbortSignal }): Promise<Response>;
  headersOf(session: string): Readonly<Record<string, string>> | undefined;
  /** The local file an address of the app's own page stands for, or null. */
  localFile(url: string): Promise<string | null>;
  events: StreamEvents;
  retryDelaysMs?: number[];
}

/** A segment on its way before mpv asks for it; mpv reads it from here while it still arrives. */
class Preparation {
  readonly abort = new AbortController();
  readonly chunks: Uint8Array[] = [];
  /** Set once the server has answered. */
  response: Response | null = null;
  length = -1;
  complete = false;
  /** Not read on until then: another one needs the line more. */
  held: Promise<void> | null = null;
  readonly nearlyDone: Promise<void>;
  markNearlyDone!: () => void;
  private readonly scanner = new FirstKeyframe();
  /** Seconds from its start to its first keyframe; null where that cannot be told, undefined while not come. */
  private keyframe: number | null | undefined;
  private finished = false;
  private waiting: Array<() => void> = [];

  constructor() {
    this.nearlyDone = new Promise((resolve) => { this.markNearlyDone = resolve; });
  }

  scan(chunk: Uint8Array): void {
    if (this.keyframe === undefined) this.keyframe = this.scanner.push(chunk);
  }

  begin(response: Response, length: number): void {
    this.response = response;
    this.length = length;
    this.wake();
  }

  add(chunk: Uint8Array): void {
    this.chunks.push(chunk);
    this.scan(chunk);
    this.wake();
  }

  /** Nothing more comes, whether it is whole or not. */
  finish(): void {
    this.finished = true;
    this.markNearlyDone();
    this.wake();
  }

  private wake(): void {
    for (const go of this.waiting.splice(0)) go();
  }

  private async change(): Promise<void> {
    if (!this.finished) await new Promise<void>((resolve) => { this.waiting.push(resolve); });
  }

  /** Whether a keyframe stands before `seconds` from its start, known as soon as that much has come; null
   * where it cannot be told. */
  async hasKeyframeBefore(seconds: number): Promise<boolean | null> {
    while (this.keyframe === undefined && !this.finished && this.scanner.reached <= seconds) await this.change();
    if (this.keyframe === undefined) return this.complete || this.scanner.reached > seconds ? false : null;
    return this.keyframe === null ? null : this.keyframe <= seconds;
  }

  /** From its first byte on; null where it has to be had otherwise. */
  async read(signal: AbortSignal): Promise<Upstream | null> {
    const stop = () => this.wake();
    signal.addEventListener("abort", stop, { once: true });
    while (!this.response && !this.finished && !signal.aborted) await this.change();
    // Of an answer of unknown length nobody can tell where it broke off.
    if (this.response && this.length < 0) while (!this.finished && !signal.aborted) await this.change();
    if (!this.response || (this.length < 0 && !this.complete)) return null;
    let next = 0;
    return {
      response: this.response,
      length: this.length,
      read: async () => {
        while (next >= this.chunks.length && !this.finished) {
          signal.throwIfAborted();
          await this.change();
        }
        return this.chunks[next++] ?? null;
      },
      close: () => signal.removeEventListener("abort", stop),
    };
  }
}

class Stream {
  readonly timelines = new Map<string, Segment[]>();
  readonly preparing = new Map<string, Preparation>();
  readonly inline = new Map<string, string>();
  readonly closing = new AbortController();
  from: string | null = null;
  to: string | null = null;
  renewals = 0;
  /** Counts the places prepared for: only the last one matters. */
  turn = 0;
  /** The last segment came in less time than its server took to answer: loading one more holds up nothing. */
  fastLine = false;
  /** It took long enough for two at a time to hold each other up. */
  slowLine = false;
  /** While the place of the last seek is being looked for. */
  seeking: Promise<unknown> | null = null;
  /** Aborted by a seek on a slow line. */
  place = new AbortController();
  /** Directory of the first playlist as it was answered, after redirects: what its segments lie under. */
  landed: string | null = null;
  readonly waiting = new Set<() => void>();

  constructor(readonly id: string, readonly session: string, readonly maxHeight: number, readonly start: number) {}

  get closed(): boolean { return this.closing.signal.aborted; }

  rewrite(url: string): string {
    if (this.to === null) return url;
    for (const old of [this.from, this.landed]) if (old && url.startsWith(old)) return this.to + url.slice(old.length);
    return url;
  }

  wake(): void {
    for (const go of [...this.waiting]) go();
  }

  /** Until a renewed link, the end of the stream or of the request, or `ms`. */
  async waitForRenewal(renewals: number, ms: number, signal: AbortSignal): Promise<void> {
    if (this.closed || signal.aborted || this.renewals !== renewals) return;
    await new Promise<void>((resolve) => {
      const go = () => {
        clearTimeout(timer);
        this.waiting.delete(go);
        signal.removeEventListener("abort", go);
        resolve();
      };
      const timer = ms === Infinity ? undefined : setTimeout(go, ms);
      this.waiting.add(go);
      signal.addEventListener("abort", go);
    });
  }
}

/** An answer being read, with how much of it there is (-1: not told) and a watch on it standing still. */
interface Upstream { response: Response; length: number; read(): Promise<Uint8Array | null>; close(): void }

export class StreamServer {
  private readonly cache: SegmentCache;
  private readonly secret = randomUUID();
  private readonly streams = new Map<string, Stream>();
  private readonly server = http.createServer((request, response) => {
    this.answer(request, response).catch(() => response.destroy());
  });
  private readonly retryDelays: number[];

  constructor(private readonly options: StreamServerOptions) {
    this.cache = new SegmentCache(options.cacheDirectory);
    this.retryDelays = options.retryDelaysMs ?? [500, 1_000, 2_000, 4_000, 8_000];
    // mpv keeps a connection between requests as long as it plays.
    this.server.keepAliveTimeout = 60_000;
  }

  private listening: Promise<void> | null = null;
  listen(): Promise<void> {
    return (this.listening ??= new Promise((resolve, reject) => {
      this.server.once("error", reject);
      this.server.listen(0, "127.0.0.1", resolve);
    }));
  }

  /** Opens a stream of the page's playback session; its addresses work until close. */
  open(session: string, maxHeight: number, start = 0): string {
    const id = randomUUID();
    this.streams.set(id, new Stream(id, session, maxHeight, start));
    return id;
  }

  /** The address mpv is given for `url`; a playlist written into a data: address is served from memory. */
  async address(stream: string, url: string, playlist: boolean): Promise<string> {
    if (!url.startsWith("data:")) return this.addressOf(stream, url, playlist ? PLAYLIST : FILE);
    const comma = url.indexOf(",");
    const body = url.slice(comma + 1);
    const text = url.slice(0, comma).endsWith(";base64") ? Buffer.from(body, "base64").toString("utf8") : decodeURIComponent(body);
    // A downloaded episode is one file behind a playlist of a single segment. Within a segment ffmpeg
    // only finds a place by reading up to it, in a file it goes straight there.
    const file = onlyFile(text);
    if (file) return this.addressOf(stream, file, FILE);
    const key = `inline:${randomUUID()}`;
    this.streams.get(stream)?.inline.set(key, (await expandFragments(text, this.options.localFile).catch(() => null)) ?? text);
    return this.addressOf(stream, key, PLAYLIST);
  }

  private addressOf(stream: string, url: string, name: string): string {
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}/${this.secret}/${stream}/${name}?u=${encodeURIComponent(url)}`;
  }

  /** From now on what lay under `original`'s directory is asked for under `fresh`'s; waiting requests go on. */
  renew(stream: string, original: string, fresh: string): void {
    const state = this.streams.get(stream);
    if (!state) return;
    state.from = directoryOf(original);
    state.to = directoryOf(fresh);
    state.renewals++;
    state.wake();
  }

  close(stream: string): void {
    const state = this.streams.get(stream);
    if (!state) return;
    this.streams.delete(stream);
    state.closing.abort();
    state.wake();
    for (const preparation of state.preparing.values()) preparation.abort.abort();
  }

  shutdown(): void {
    for (const id of [...this.streams.keys()]) this.close(id);
    this.server.close();
    this.server.closeAllConnections();
  }

  cacheSize(): Promise<number> { return this.cache.size(); }
  clearCache(): Promise<void> { return this.cache.clear(); }

  /**
   * mpv is about to go to `seconds`: what it will read there is loaded at once, where it would ask for one
   * segment after the other and wait for each. What an earlier place needed is dropped.
   * The answer is how much earlier than `seconds` it has to set out: from the start of the segment that has
   * a keyframe before the place, or EARLY_SECONDS where that cannot be told.
   */
  async prepare(stream: string, seconds: number): Promise<number> {
    const state = this.streams.get(stream);
    if (!state) return EARLY_SECONDS;
    const found = this.prepareAt(state, seconds);
    state.seeking = found;
    if (state.slowLine) {
      state.place.abort();
      state.place = new AbortController();
    }
    void found.finally(() => { if (state.seeking === found) state.seeking = null; });
    return found;
  }

  private async prepareAt(state: Stream, seconds: number): Promise<number> {
    const turn = ++state.turn;
    const [segments, ...others] = state.timelines.values();
    const at = segments?.findIndex((segment) => seconds < segment.end) ?? -1;
    const early = others.length || at < 0 ? null : await this.exactStart(state, segments, at, seconds, turn);
    if (early !== null || state.turn !== turn) return early ?? EARLY_SECONDS;
    this.want(state, [...state.timelines.values()].flatMap((list) =>
      list.filter((segment) => segment.end > seconds - EARLY_SECONDS && segment.start <= seconds + 1).slice(0, PREPARE_AT_MOST)));
    return EARLY_SECONDS;
  }

  private async exactStart(state: Stream, segments: Segment[], at: number, seconds: number, turn: number): Promise<number | null> {
    // The one before is needed for about every third place: asked for along with it and dropped if not,
    // unless the line is so slow that it would only hold this one up.
    this.want(state, segments.slice(Math.max(0, state.slowLine ? at : at - 1), at + 1));
    // mpv shows nothing until the following one begins to arrive.
    const next = segments[at + 1];
    if (next && state.fastLine) this.load(state, next.url);
    void state.preparing.get(segments[at].url)?.nearlyDone.then(() => { if (next && state.turn === turn) this.load(state, next.url); });
    for (let index = at; index >= Math.max(0, at - 2); index--) {
      const segment = segments[index];
      const found = await this.load(state, segment.url)?.hasKeyframeBefore(seconds - segment.start - KEYFRAME_MARGIN);
      if (state.turn !== turn || found === undefined || found === null) return null;
      if (!found && index > 0) {
        // The one before comes first now, the rest of this one after it.
        const before = this.load(state, segments[index - 1].url);
        const here = state.preparing.get(segment.url);
        if (state.slowLine && before && here) here.held = before.nearlyDone;
        continue;
      }
      const needed = new Set(segments.slice(index, at + 2).map((item) => item.url));
      for (const [url, preparation] of state.preparing) if (!needed.has(url)) preparation.abort.abort();
      // Half a second into it: the times of a playlist are not exact.
      return Math.max(0, seconds - segment.start - 0.5);
    }
    return null;
  }

  /** Loads `segments`, and nothing else any more. */
  private want(state: Stream, segments: Segment[]): void {
    const wanted = new Set(segments.map((segment) => segment.url));
    for (const [url, preparation] of state.preparing) if (!wanted.has(url)) preparation.abort.abort();
    for (const url of wanted) this.load(state, url);
  }

  private load(state: Stream, url: string): Preparation | null {
    if (!/^https?:/i.test(url)) return null;
    const known = state.preparing.get(url);
    if (known && !known.abort.signal.aborted) return known;
    const preparation = new Preparation();
    state.preparing.set(url, preparation);
    void this.fill(state, url, preparation)
      // mpv's own request follows, with all the patience there is.
      .catch(() => undefined)
      .finally(() => {
        preparation.finish();
        if (state.preparing.get(url) === preparation) state.preparing.delete(url);
      });
    return preparation;
  }

  private async fill(state: Stream, url: string, preparation: Preparation): Promise<void> {
    const cached = await this.cache.get(url);
    if (cached) {
      preparation.scan(await fs.readFile(cached.path));
      preparation.complete = true;
      return;
    }
    const askedAt = performance.now();
    const upstream = await this.fetch(state.session, state.rewrite(url), null, preparation.abort.signal);
    try {
      const { response, length } = upstream;
      if (response.status !== 200) throw new Error(`HTTP ${response.status}`);
      const startedAt = performance.now();
      preparation.begin(response, length);
      let total = 0;
      let first = 0;
      for (let chunk = await upstream.read(); chunk; chunk = await upstream.read()) {
        total += chunk.length;
        if (total > OBJECT_LIMIT_BYTES) throw new Error("too large");
        preparation.add(chunk);
        // As long before the end as an answer takes to begin. What came along with the answer tells
        // nothing of the line.
        const reading = performance.now() - startedAt;
        if (reading < MEASURE_MS) first = total;
        else if (length >= 0 && ((length - total) * reading) / (total - first) <= startedAt - askedAt) preparation.markNearlyDone();
        await preparation.held;
      }
      if (length >= 0 && length !== total) throw new Error("cut short");
      preparation.complete = true;
      const reading = performance.now() - startedAt;
      state.fastLine = reading <= startedAt - askedAt;
      state.slowLine = reading >= SLOW_MS;
      const part = this.cache.newPart();
      try {
        await fs.writeFile(part, preparation.chunks);
        await this.cache.commit(part, url);
      } finally {
        await fs.rm(part, { force: true });
      }
      this.options.events.onReceived(state.id, url, total, 0, false);
    } finally {
      upstream.close();
    }
  }

  /** Puts `urls` into the cache for an episode about to be opened; the bytes that took. */
  async preload(session: string, urls: string[]): Promise<number> {
    let loaded = 0;
    for (const url of urls) if (!(await this.cache.get(url))) loaded += await this.store(session, url, url, new AbortController().signal);
    return loaded;
  }

  /** Loads `from` into the cache as `url`; its size. */
  private async store(session: string, url: string, from: string, signal: AbortSignal): Promise<number> {
    const upstream = await this.fetch(session, from, null, signal);
    const part = this.cache.newPart();
    let file: FileHandle | null = null;
    let total = 0;
    try {
      if (upstream.response.status !== 200) throw new Error(`HTTP ${upstream.response.status}`);
      file = await fs.open(part, "w");
      for (let chunk = await upstream.read(); chunk; chunk = await upstream.read()) {
        total += chunk.length;
        if (total > OBJECT_LIMIT_BYTES) throw new Error("too large");
        await file.write(chunk);
      }
      if (upstream.length >= 0 && upstream.length !== total) throw new Error("cut short");
      await file.close();
      file = null;
      await this.cache.commit(part, url);
      return total;
    } finally {
      upstream.close();
      await file?.close();
      await fs.rm(part, { force: true });
    }
  }

  // --- what mpv asks for ---

  private async answer(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const asked = new URL(request.url ?? "/", "http://127.0.0.1");
    const [, secret, id, name] = asked.pathname.split("/");
    const stream = secret === this.secret ? this.streams.get(id) : undefined;
    const url = asked.searchParams.get("u");
    if (!stream || !url || (request.method !== "GET" && request.method !== "HEAD")) return end(response, 404);
    // mpv closed the connection: a seek, another stream, or the end.
    const gone = new AbortController();
    response.on("close", () => { if (!response.writableFinished) gone.abort(); });
    const signal = AbortSignal.any([gone.signal, stream.closing.signal]);
    const place = stream.place.signal;
    if (name === PLAYLIST) return this.playlist(stream, url, response, signal);
    const range = request.headers.range ?? null;
    const local = await this.options.localFile(url).catch(() => "");
    if (local === "") return end(response, 404);
    if (local) return sendFile(local, range, request, response);
    if (name !== SEGMENT) return this.relay(stream, url, range, false, request, response, signal, place);
    // ffmpeg asks for a segment from its first byte on, which is all of it.
    const whole = range === null || range === "bytes=0-";
    if (!whole) return this.relay(stream, url, range, false, request, response, signal, place);
    const prepared = await stream.preparing.get(url)?.read(signal);
    if (prepared) return this.relay(stream, url, null, false, request, response, signal, place, prepared);
    const cached = await this.cache.get(url);
    if (!cached) return this.relay(stream, url, null, true, request, response, signal, place);
    this.options.events.onReceived(stream.id, url, cached.size, 0, true);
    return sendFile(cached.path, null, request, response);
  }

  private async playlist(stream: Stream, url: string, response: ServerResponse, signal: AbortSignal): Promise<void> {
    let base = url;
    let text = stream.inline.get(url);
    if (text === undefined) {
      for (let attempt = 0; text === undefined; attempt++) {
        const upstream = await this.fetchPatiently(stream, url, null, true, signal);
        if (!upstream) return end(response, 502);
        base = upstream.response.url || url;
        try {
          const chunks: Uint8Array[] = [];
          let size = 0;
          for (let chunk = await upstream.read(); chunk; chunk = await upstream.read()) {
            chunks.push(chunk);
            size += chunk.length;
            if (size > MAX_PLAYLIST) return end(response, 502);
          }
          this.options.events.onReceived(stream.id, url, size, 0, false);
          text = Buffer.concat(chunks).toString("utf8");
        } catch (error) {
          if (signal.aborted || attempt >= this.retryDelays.length) throw error;
          await stream.waitForRenewal(stream.renewals, this.retryDelays[attempt], signal);
        } finally {
          upstream.close();
        }
      }
    }
    stream.landed ??= directoryOf(base);
    if (!isPlaylist(text)) {
      this.options.events.onRefused(stream.id, url, 200, "not a playlist", true);
      return end(response, 502);
    }
    const renditions = heightsOf(text, stream.maxHeight);
    if (renditions) this.options.events.onRenditions(stream.id, renditions.heights, renditions.height);
    const segments = playlistSegments(text, base);
    if (segments.length) {
      stream.timelines.set(url, segments);
      if (stream.start > 0) void this.prepareAt(stream, stream.start).then((early) => { if (!stream.closed) this.options.events.onStart(stream.id, early); });
    }
    const body = Buffer.from(rewritePlaylist(text, base, stream.maxHeight, (target, kind) => this.addressOf(stream.id, target, kind === "playlist" ? PLAYLIST : SEGMENT)));
    response.writeHead(200, { "Content-Type": "application/vnd.apple.mpegurl", "Content-Length": body.length });
    response.end(body);
  }

  /** `keep`: a segment asked for as a whole, kept for the next time. A film-sized file is not.
   * `prepared`: one on its way already, which is kept and told of there. */
  private async relay(stream: Stream, url: string, range: string | null, keep: boolean, request: IncomingMessage, response: ServerResponse, signal: AbortSignal, place: AbortSignal, prepared?: Upstream): Promise<void> {
    let upstream = prepared ?? await this.fetchPatiently(stream, url, range, false, signal);
    if (!upstream) return end(response, 502);
    const { length } = upstream;
    // On a slow line what mpv still reads at the old place is broken off while a seek looks for the new one.
    // It goes on right after: mpv cannot leave while it waits for an answer.
    const breakOff = () => upstream?.close();
    if (length >= 0) {
      if (place.aborted) breakOff();
      else place.addEventListener("abort", breakOff, { once: true });
    }
    const { status, headers } = upstream.response;
    const contentRange = headers.get("content-range");
    const kept = keep && status === 200 && length > 0 && length <= OBJECT_LIMIT_BYTES && request.method === "GET";
    const part = kept ? this.cache.newPart() : null;
    let copy: FileHandle | null = null;
    try {
      copy = part ? await fs.open(part, "w").catch(() => null) : null;
      response.writeHead(status, {
        "Content-Type": headers.get("content-type") ?? "application/octet-stream",
        ...(length >= 0 ? { "Content-Length": length } : { Connection: "close" }),
        ...(contentRange ? { "Content-Range": contentRange } : {}),
        ...(status === 206 || headers.get("accept-ranges") === "bytes" ? { "Accept-Ranges": "bytes" } : {}),
      });
      if (request.method === "HEAD") return void response.end();
      const first = Number(/bytes (\d+)-/.exec(contentRange ?? "")?.[1] ?? 0);
      let sent = 0;
      let reported = 0;
      let receivedMs = 0;
      /** What to pass over where the server starts from the beginning again. */
      let skip = 0;
      while (length < 0 || sent < length) {
        const startedAt = performance.now();
        let chunk: Uint8Array | null;
        try {
          chunk = await upstream.read();
        } catch (error) {
          if (signal.aborted || length < 0) throw error;
          chunk = null;
        }
        if (chunk) {
          receivedMs += performance.now() - startedAt;
          if (skip > 0) {
            const over = Math.min(skip, chunk.length);
            skip -= over;
            chunk = chunk.subarray(over);
            if (chunk.length === 0) continue;
          }
          if (length >= 0 && sent + chunk.length > length) chunk = chunk.subarray(0, length - sent);
          await copy?.write(chunk);
          if (!response.write(chunk)) await drained(response, signal);
          sent += chunk.length;
          // A long file never ends: what it brings is told as it comes.
          if (!kept && !prepared && sent - reported >= REPORT_EVERY) {
            this.options.events.onReceived(stream.id, url, sent - reported, 0, false);
            reported = sent;
          }
          continue;
        }
        if (length < 0) break;
        // Cut off in the middle: on from here, instead of a hole in the picture.
        upstream.close();
        if (stream.seeking) await stream.seeking;
        else if (!place.aborted) await stream.waitForRenewal(stream.renewals, this.retryDelays[0], signal);
        upstream = await this.fetchPatiently(stream, url, `bytes=${first + sent}-${first + length - 1}`, false, signal);
        if (!upstream) return void response.destroy();
        // Ranges are not known there: from the start again, up to where it stopped.
        skip = upstream.response.status === 206 ? 0 : first + sent;
      }
      response.end();
      if (!prepared) this.options.events.onReceived(stream.id, url, sent - reported, kept ? Math.round(receivedMs) : 0, false);
      if (part && copy) {
        await copy.close();
        copy = null;
        await this.cache.commit(part, url);
      }
    } finally {
      place.removeEventListener("abort", breakOff);
      upstream?.close();
      await copy?.close();
      if (part) await fs.rm(part, { force: true });
    }
  }

  // --- upstream ---

  private async fetch(session: string, url: string, range: string | null, signal: AbortSignal): Promise<Upstream> {
    const headers: Record<string, string> = {};
    for (const [name, value] of Object.entries(this.options.headersOf(session) ?? {})) if (!/^(accept-encoding|range)$/i.test(name)) headers[name] = value;
    if (range) headers.Range = range;
    const abort = new AbortController();
    const stalled = () => abort.abort(new Error("no answer"));
    let timer = setTimeout(stalled, STALLED_MS);
    const both = AbortSignal.any([signal, abort.signal]);
    let response: Response;
    try {
      response = await this.options.fetch(url, { headers, signal: both });
    } finally {
      clearTimeout(timer);
    }
    const reader = response.body?.getReader();
    // An answer that is unpacked on the way has another length than the one told.
    const packed = !/^(identity)?$/i.test(response.headers.get("content-encoding") ?? "");
    const told = response.headers.get("content-length");
    return {
      response,
      length: packed || told === null ? -1 : Number(told),
      async read() {
        if (!reader) return null;
        timer = setTimeout(stalled, STALLED_MS);
        try {
          const { done, value } = await reader.read();
          return done ? null : value;
        } finally {
          clearTimeout(timer);
        }
      },
      close() {
        abort.abort();
        void reader?.cancel().catch(() => undefined);
      },
    };
  }

  /** The answer for `url`, however long it takes; null once nobody waits for it. */
  private async fetchPatiently(stream: Stream, url: string, range: string | null, playlist: boolean, signal: AbortSignal): Promise<Upstream | null> {
    let attempt = 0;
    while (!signal.aborted) {
      const { renewals } = stream;
      let status = 0;
      let reason: string;
      try {
        const upstream = await this.fetch(stream.session, stream.rewrite(url), range, signal);
        if (upstream.response.ok) return upstream;
        status = upstream.response.status;
        reason = `HTTP ${status}`;
        upstream.close();
      } catch (error) {
        reason = error instanceof Error ? error.message : String(error);
      }
      if (signal.aborted) return null;
      // What the server says no to, it will say no to again; the rest may pass.
      const final = status >= 400 && status < 500 && status !== 408 && status !== 429;
      if (!final && attempt < this.retryDelays.length) {
        await stream.waitForRenewal(renewals, this.retryDelays[attempt++], signal);
        continue;
      }
      this.options.events.onRefused(stream.id, url, status, reason, playlist);
      await stream.waitForRenewal(renewals, Infinity, signal);
      attempt = 0;
    }
    return null;
  }
}

function end(response: ServerResponse, status: number): void {
  if (response.headersSent) return void response.destroy();
  response.writeHead(status, { "Content-Length": 0 });
  response.end();
}

async function drained(response: ServerResponse, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  await new Promise<void>((resolve, reject) => {
    const done = () => { response.off("drain", done); signal.removeEventListener("abort", stop); resolve(); };
    const stop = () => { response.off("drain", done); reject(signal.reason as Error); };
    response.once("drain", done);
    signal.addEventListener("abort", stop, { once: true });
  });
}

async function sendFile(file: string, range: string | null, request: IncomingMessage, response: ServerResponse): Promise<void> {
  const { size } = await fs.stat(file);
  const match = /bytes=(\d+)-(\d*)/.exec(range ?? "");
  const from = match ? Number(match[1]) : 0;
  const to = Math.min(match?.[2] ? Number(match[2]) : size - 1, size - 1);
  if (from > to) {
    response.writeHead(416, { "Content-Range": `bytes */${size}`, "Content-Length": 0 });
    return void response.end();
  }
  response.writeHead(match ? 206 : 200, {
    "Content-Type": "application/octet-stream", "Accept-Ranges": "bytes", "Content-Length": to - from + 1,
    ...(match ? { "Content-Range": `bytes ${from}-${to}/${size}` } : {}),
  });
  if (request.method === "HEAD") return void response.end();
  const source = createReadStream(file, { start: from, end: to, highWaterMark: 256 * 1024 });
  source.on("error", () => response.destroy());
  response.on("close", () => source.destroy());
  source.pipe(response);
}
