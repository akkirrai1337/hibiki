// mpv's own process (an Electron utility process, started by player.ts): it holds the native module and
// turns the page's wishes into mpv's properties, and what mpv says into the player's events. Pictures go
// from here to the page directly, so a busy main process holds up neither them nor the sound.
// The counterpart of the phone's mpv/MpvPlayer.kt.
import { createRequire } from "node:module";
import type { MessagePortMain } from "electron";
import type { NativeAudioTrack } from "@shared/nativePlayer";
import type { FrameMessage, HostAnswer, HostPlay, HostRequest, HostStart, NativeEventBody } from "./protocol";

interface MpvMessage extends Partial<FrameMessage> { type: string; name?: string; value?: string | number }

interface MpvModule {
  create(library: string, page: number, options: Record<string, string>, callback: (message: MpvMessage) => void, vendor: number, device: number): void;
  command(...words: string[]): void;
  set(property: string, value: string | number): void;
  observe(property: string, isNumber: boolean): void;
  get(property: string): string | undefined;
  release(slot: number): void;
  statistics(): { shown: number; skipped: number };
  destroy(): void;
}

const TIME_EVERY_MS = 200;
/** A stream joined between keyframes has the decoder complain of every frame up to the next one. */
const NOISE = /non-existing PPS|decode_slice_header|no frame!|Audio device underrun|co located POCs unavailable|mmco: unref short failure/;

const OPTIONS: Record<string, string> = {
  config: "no", "load-scripts": "no", ytdl: "no", terminal: "no",
  osc: "no", "osd-level": "0", "input-default-bindings": "no",
  // The page has the system's media keys (navigator.mediaSession).
  "input-media-keys": "no", "media-controls": "no",
  hwdec: "d3d11va",
  "audio-client-name": "hibiki",
  // The page draws the subtitles, with its own style and place for them.
  sid: "no", "sub-auto": "no", "audio-file-auto": "no",
  idle: "yes",
  // The last picture stays at the end, as in the page's own player, and the page says what follows.
  "keep-open": "yes", "keep-open-pause": "no",
  "hr-seek": "yes",
  cache: "yes", "cache-pause-wait": "1",
  "demuxer-max-bytes": "96MiB", "demuxer-max-back-bytes": "32MiB",
  // The stream server answers when it has something: a wait there is not a dead connection.
  "network-timeout": "0",
  // Its addresses have none of the file names ffmpeg goes by.
  "demuxer-lavf-o": "allowed_extensions=ALL,extension_picky=0",
};

/** As the page's own (stableVolume.ts): 4:1 above -28 dB with a soft knee, and the loudness given back. */
const STABLE_VOLUME = "lavfi=[acompressor=threshold=-28dB:ratio=4:attack=5:release=250:knee=8:makeup=11dB,alimiter=limit=-1dB:level=disabled]";

const { parentPort } = process;
const say = (answer: HostAnswer) => parentPort.postMessage(answer);
let mpv: MpvModule | null = null;
let frames: MessagePortMain | null = null;

let load = 0;
let hls = false;
let early = 0;
/** As the page wants it; while a seek waits for its place, mpv stands still all the same. */
let paused = false;
let holding = false;
let position = 0;
let buffered = 0;
let buffer = { seconds: 40, hold: false };
let width = 0;
let height = 0;
let lastTimeAt = 0;
let lastLine = "";
/** Files handed to mpv whose start it has not reported yet: until it has, what it says is of the one before. */
let starting = 0;
/** Pictures drawn between two streams are of neither. */
let showing = false;

const send = (event: NativeEventBody) => { if (load) say({ type: "event", event: { ...event, load } }); };
const number = (property: string) => Number(mpv?.get(property) ?? 0) || 0;

function sendTime(): void {
  const now = performance.now();
  if (now - lastTimeAt < TIME_EVERY_MS) return;
  lastTimeAt = now;
  send({ type: "time", position, buffered });
}

function onProperty(name: string, value: string | number | undefined): void {
  if (value === undefined) return;
  if (name === "dwidth" || name === "dheight") {
    if (name === "dwidth") width = Number(value);
    else height = Number(value);
    sendSize();
    return;
  }
  if (starting > 0) return;
  switch (name) {
    case "time-pos": position = Number(value); return sendTime();
    case "demuxer-cache-time": buffered = Number(value); return sendTime();
    case "duration": return send({ type: "duration", duration: Number(value) });
    case "paused-for-cache": return send({ type: "buffering", value: value === "yes" });
    case "eof-reached": if (value === "yes") send({ type: "ended", position });
  }
}

function sendSize(): void {
  if (starting === 0 && width > 0 && height > 0) send({ type: "size", width, height });
}

function onLoaded(): void {
  showing = true;
  const audioTracks: NativeAudioTrack[] = [];
  for (let index = 0; index < number("track-list/count"); index++) {
    const track = (field: string) => mpv?.get(`track-list/${index}/${field}`);
    if (track("type") !== "audio") continue;
    audioTracks.push({ id: Number(track("id")), title: track("title") ?? null, lang: track("lang") ?? null, selected: track("selected") === "yes" });
  }
  send({ type: "loaded", duration: number("duration"), audioTracks });
  sendSize();
}

function onMessage(message: MpvMessage): void {
  switch (message.type) {
    case "frame":
      if (showing && starting === 0 && frames) frames.postMessage({ slot: message.slot, width: message.width, height: message.height, handle: message.handle });
      else mpv?.release(message.slot!);
      return;
    case "property": return onProperty(message.name!, message.value);
    case "start": starting = Math.max(0, starting - 1); return;
    case "loaded": if (starting === 0) onLoaded(); return;
    case "restart": if (starting === 0) send({ type: "restart", position: Number(mpv?.get("time-pos") ?? position) }); return;
    case "end": if (starting === 0 && message.name === "error") send({ type: "error", reason: `mpv could not play the stream (${message.value})` }); return;
    case "refused": return send({ type: "log", message: `mpv refused a command: ${message.value}` });
    case "log": {
      // The addresses carry the stream's link, which plays for anyone who has it.
      const line = String(message.value ?? "").trim().replace(/https?:\/\/\S+/g, "<address>");
      if (!line || line === lastLine || NOISE.test(line)) return;
      lastLine = line;
      send({ type: "log", message: `${message.name}: ${line}` });
    }
  }
}

function start(request: HostStart): void {
  const module = createRequire(import.meta.url)(request.module) as MpvModule;
  module.create(request.library, request.page, OPTIONS, onMessage, request.vendor, request.device);
  mpv = module;
  for (const name of ["time-pos", "duration", "demuxer-cache-time"]) module.observe(name, true);
  for (const name of ["paused-for-cache", "eof-reached"]) module.observe(name, false);
}

function applyBuffer(): void {
  const seconds = buffer.hold ? 0 : buffer.seconds;
  mpv?.set("cache-secs", seconds);
  mpv?.set("demuxer-readahead-secs", seconds);
}

function applyVolume(value: number, muted: boolean): void {
  // mpv's volume is cubic, the page's linear.
  mpv?.set("volume", Math.cbrt(Math.min(1, Math.max(0, value))) * 100);
  mpv?.set("mute", muted ? "yes" : "no");
}

function play(player: MpvModule, request: HostPlay): void {
  load = request.load;
  hls = request.early > 0;
  early = request.early;
  paused = request.paused;
  holding = false;
  position = buffered = request.start;
  showing = false;
  buffer = { seconds: request.bufferSeconds, hold: false };
  applyBuffer();
  player.set("start", request.start > 0 ? request.start.toFixed(3) : "none");
  // An HLS segment need not begin with a keyframe - Kodik's are 6 s long with one every 7.5 - so a seek
  // sets out this much earlier and decodes on to the exact place, instead of starting past it. Where the
  // keyframes are the stream server finds out (its prepare), and says how early is enough.
  player.set("hr-seek-demuxer-offset", early);
  player.set("speed", request.speed);
  applyVolume(request.volume, request.muted);
  player.set("pause", request.paused ? "yes" : "no");
  player.set("aid", "auto");
  player.command("change-list", "audio-files", "clr", "");
  if (request.audioAddress) player.command("change-list", "audio-files", "append", request.audioAddress);
  player.set("af", request.stableVolume ? STABLE_VOLUME : "");
  starting++;
  player.command("loadfile", request.address, "replace");
}

/** The end of the stretch mpv holds in memory around `seconds`, or null when it has to be loaded. */
function cachedTo(player: MpvModule, seconds: number): number | null {
  try {
    const state = JSON.parse(player.get("demuxer-cache-state") ?? "{}") as { "seekable-ranges"?: Array<{ start: number; end: number }> };
    return state["seekable-ranges"]?.find((range) => seconds >= range.start && seconds < range.end)?.end ?? null;
  } catch {
    return null;
  }
}

/** To `position`, reading from `offset` before it. */
function seek(player: MpvModule, bufferedTo: number, offset: number): void {
  buffered = bufferedTo;
  player.set("hr-seek-demuxer-offset", offset);
  player.command("seek", position.toFixed(3), "absolute+exact");
  if (!holding) return;
  holding = false;
  player.set("pause", paused ? "yes" : "no");
}

function handle(player: MpvModule, request: HostRequest): void {
  switch (request.type) {
    case "play": return play(player, request);
    case "stop":
      load = 0;
      showing = false;
      return player.command("stop");
    case "paused":
      paused = request.value;
      if (!holding) player.set("pause", paused ? "yes" : "no");
      return;
    case "early":
      // Of the start; a seek since then has its own.
      if (starting > 0 || !showing) player.set("hr-seek-demuxer-offset", request.value);
      return;
    case "seek": {
      position = request.position;
      const cached = cachedTo(player, position);
      // What mpv holds it knows the keyframes of: no need to set out early there.
      if (cached !== null || !hls) return seek(player, cached ?? position, cached === null ? early : 0);
      // What played goes silent at once, not when the new place has been found.
      holding = true;
      player.set("pause", "yes");
      return say({ type: "wanted", turn: request.turn, position });
    }
    case "go":
      position = request.position;
      return seek(player, position, request.early);
    case "speed": return player.set("speed", request.value);
    case "volume": return applyVolume(request.value, request.muted);
    case "stableVolume": return player.set("af", request.value ? STABLE_VOLUME : "");
    case "buffer":
      buffer = request;
      return applyBuffer();
    case "audioTrack": return player.set("aid", request.id);
    case "statistics":
      return say({ type: "statistics", id: request.id, value: {
        dropped: number("frame-drop-count") + number("decoder-frame-drop-count"),
        shown: player.statistics().shown,
        decoder: player.get("hwdec-current") ?? "",
        codec: player.get("video-codec") ?? "",
      } });
  }
}

parentPort.on("message", ({ data, ports }) => {
  const request = data as HostRequest;
  try {
    if (request.type === "start") {
      frames = ports[0];
      frames.on("message", ({ data: answer }) => mpv?.release((answer as { release: number }).release));
      frames.start();
      start(request);
    } else if (request.type === "quit") {
      mpv?.destroy();
      process.exit(0);
    } else if (mpv) {
      handle(mpv, request);
    }
  } catch (error) {
    say({ type: "failed", reason: error instanceof Error ? error.message : String(error) });
  }
});
