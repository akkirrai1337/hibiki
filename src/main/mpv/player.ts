// mpv as the page's player drives it on Windows (shared/nativePlayer.ts): its process (host.ts), the
// server that brings it its streams (streamServer.ts), and the way its pictures take to the page. The
// counterpart of the phone's HibikiMpvPlugin.kt.
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { app, ipcMain, MessageChannelMain, powerSaveBlocker, session, utilityProcess, type UtilityProcess, type WebContents } from "electron";
import { IPC } from "@shared/ipc";
import type { NativePlayer, NativePlayerEvent, NativePlayerLoad } from "@shared/nativePlayer";
import { logger } from "../../core/logger";
import { getPlatform } from "../../core/platform";
import { isHardwareAccelerationEnabled } from "../hardwareAcceleration";
import { playerSessionHeaders } from "../playerHeaders";
import type { HostAnswer, HostRequest, HostStatistics, NativeEventBody } from "./protocol";
import { EARLY_SECONDS, StreamServer } from "./streamServer";

/** The next episode opens within this; after it, mpv's memory is worth more than its start-up. */
const IDLE_MS = 20_000;
/** Longer than mpv takes to close; past it the process is ended. */
const QUIT_MS = 3_000;
const DOWNLOADS = "hibiki-download://local/";

const folder = () => (app.isPackaged ? path.join(process.resourcesPath, "mpv") : path.join(app.getAppPath(), "native/mpv/bin"));
const files = () => ({ module: path.join(folder(), "hibiki_mpv.node"), library: path.join(folder(), "libmpv-2.dll") });

/** Whether this copy of the app has mpv and can show its pictures, which come as the graphics card's own. */
export function isMpvAvailable(): boolean {
  if (process.platform !== "win32" || !isHardwareAccelerationEnabled()) return false;
  const { module, library } = files();
  return existsSync(module) && existsSync(library);
}

/** A downloaded episode, as the page addresses it. Only files of the downloads folder. */
async function downloadedFile(url: string): Promise<string | null> {
  if (!url.startsWith(DOWNLOADS)) return null;
  const [file, root] = await Promise.all([fs.realpath(decodeURIComponent(url.slice(DOWNLOADS.length))), fs.realpath(getPlatform().paths.downloads)]);
  if (!file.startsWith(root + path.sep)) throw new Error("not a downloaded file");
  return file;
}

async function graphicsCard(): Promise<{ vendor: number; device: number }> {
  try {
    const info = (await app.getGPUInfo("basic")) as { gpuDevice?: Array<{ active?: boolean; vendorId: number; deviceId: number }> };
    const card = info.gpuDevice?.find((item) => item.active);
    return { vendor: card?.vendorId ?? 0, device: card?.deviceId ?? 0 };
  } catch {
    return { vendor: 0, device: 0 };
  }
}

class MpvPlayer {
  private host: UtilityProcess | null = null;
  private idle: NodeJS.Timeout | undefined;
  private load = 0;
  private stream: string | null = null;
  private paused = true;
  private awake: number | null = null;
  private questions = new Map<number, (value: HostStatistics | null) => void>();
  private asked = 0;
  /** The last seek: those before it no longer matter. */
  private turn = 0;
  private card: ReturnType<typeof graphicsCard> | null = null;
  private servers: StreamServer | null = null;

  constructor(private readonly page: () => WebContents | null) {}

  private server(): StreamServer {
    return (this.servers ??= new StreamServer({
      cacheDirectory: path.join(app.getPath("userData"), "mpv-segments"),
      // Chromium's network, as for the page's own player: its proxy, DNS, cookies, and the headers that
      // playerHeaders.ts adds along a redirect. The segments have a cache of their own.
      fetch: (url, init) => session.defaultSession.fetch(url, { ...init, cache: "no-store", bypassCustomProtocolHandlers: true } as RequestInit),
      headersOf: playerSessionHeaders,
      localFile: downloadedFile,
      events: {
        onReceived: (stream, url, bytes, ms, cached) => { if (stream === this.stream) this.emit({ type: "received", url, bytes, ms, cached }); },
        onRenditions: (stream, heights, height) => { if (stream === this.stream) this.emit({ type: "renditions", heights, height }); },
        onStart: (stream, early) => { if (stream === this.stream) this.tell({ type: "early", value: early }); },
        onRefused: (stream, _url, status, reason, playlist) => { if (stream === this.stream) this.emit({ type: "refused", status, reason, playlist }); },
      },
    }));
  }

  private emit(event: NativeEventBody): void {
    if (this.load) this.pass({ ...event, load: this.load });
  }

  private pass(event: NativePlayerEvent): void {
    const page = this.page();
    if (page && !page.isDestroyed()) page.send(IPC.playerNativeEvent, event);
  }

  private tell(request: HostRequest): void {
    this.host?.postMessage(request);
  }

  private async ensureHost(): Promise<void> {
    clearTimeout(this.idle);
    this.card ??= graphicsCard();
    const card = await this.card;
    const page = this.page();
    if (this.host) return;
    if (!page) throw new Error("no page to show the picture on");
    const host = utilityProcess.fork(fileURLToPath(new URL("./mpvHost.js", import.meta.url)), [], { serviceName: "hibiki mpv" });
    this.host = host;
    host.on("message", (answer: HostAnswer) => { if (this.host === host) this.onAnswer(answer); });
    host.on("exit", (code) => {
      if (this.host !== host) return;
      this.host = null;
      this.lost(`mpv's process ended (${code})`);
    });
    const { port1, port2 } = new MessageChannelMain();
    page.postMessage(IPC.playerNativeFrames, null, [port1]);
    host.postMessage({ type: "start", ...files(), page: page.getOSProcessId(), ...card } satisfies HostRequest, [port2]);
  }

  private onAnswer(answer: HostAnswer): void {
    if (answer.type === "event") {
      if (answer.event.load === this.load) this.pass(answer.event);
    } else if (answer.type === "wanted") {
      const { turn, position } = answer;
      const { stream } = this;
      if (turn !== this.turn || !stream) return;
      void this.server().prepare(stream, position).then((early) => {
        if (turn === this.turn && stream === this.stream) this.tell({ type: "go", position, early });
      });
    } else if (answer.type === "statistics") {
      this.questions.get(answer.id)?.(answer.value);
      this.questions.delete(answer.id);
    } else {
      this.quitHost();
      this.lost(answer.reason);
    }
  }

  /** mpv is gone, or never came: the page goes on with its own player. */
  private lost(reason: string): void {
    logger.error("player:mpv", reason);
    for (const answer of this.questions.values()) answer(null);
    this.questions.clear();
    this.emit({ type: "error", reason, engine: true });
    this.keepAwake();
  }

  private quitHost(): void {
    clearTimeout(this.idle);
    const host = this.host;
    if (!host) return;
    this.host = null;
    const timer = setTimeout(() => host.kill(), QUIT_MS);
    host.once("exit", () => clearTimeout(timer));
    host.postMessage({ type: "quit" } satisfies HostRequest);
  }

  /** What Chromium does by itself for a video with sound, which this one is not: the display stays on, and
   * the page's timers keep running with the window out of sight. */
  private keepAwake(): void {
    const playing = this.load !== 0 && !this.paused && this.host !== null;
    if (playing === (this.awake !== null)) return;
    if (playing) this.awake = powerSaveBlocker.start("prevent-display-sleep");
    else {
      powerSaveBlocker.stop(this.awake!);
      this.awake = null;
    }
    const page = this.page();
    if (page && !page.isDestroyed()) page.setBackgroundThrottling(!playing);
  }

  private endStream(): void {
    if (this.stream) this.server().close(this.stream);
    this.stream = null;
  }

  /** The page has started anew, or is gone: nothing of the one before may go on playing. */
  release(): void {
    this.load = 0;
    this.endStream();
    this.keepAwake();
    this.quitHost();
  }

  shutdown(): void {
    this.release();
    this.servers?.shutdown();
  }

  readonly calls = {
    load: async (options: NativePlayerLoad) => {
      const server = this.server();
      this.endStream();
      const { load } = options;
      this.load = load;
      this.paused = options.paused;
      const stream = (this.stream = server.open(options.session, options.maxHeight, options.start));
      await Promise.all([this.ensureHost(), server.listen()]);
      const [address, audioAddress] = await Promise.all([
        server.address(stream, options.url, options.hls),
        options.audioUrl ? server.address(stream, options.audioUrl, true) : null,
      ]);
      // Stopped, or another stream, while that went on.
      if (this.load !== load) return;
      const { hls, start, speed, volume, muted, bufferSeconds, stableVolume } = options;
      this.tell({ type: "play", load, address, audioAddress, early: hls ? EARLY_SECONDS : 0, start, paused: this.paused, speed, volume, muted, bufferSeconds, stableVolume });
      this.keepAwake();
    },
    stop: async ({ load }) => {
      if (load !== this.load) return;
      this.load = 0;
      this.endStream();
      this.tell({ type: "stop" });
      this.keepAwake();
      clearTimeout(this.idle);
      this.idle = setTimeout(() => this.quitHost(), IDLE_MS);
    },
    setPaused: async ({ value }) => {
      this.paused = value;
      this.tell({ type: "paused", value });
      this.keepAwake();
    },
    seek: async ({ position }) => {
      this.tell({ type: "seek", position, turn: ++this.turn });
    },
    setSpeed: async ({ value }) => this.tell({ type: "speed", value }),
    setVolume: async ({ value, muted }) => this.tell({ type: "volume", value, muted }),
    setStableVolume: async ({ value }) => this.tell({ type: "stableVolume", value }),
    setBuffer: async ({ seconds, hold }) => this.tell({ type: "buffer", seconds, hold }),
    setAudioTrack: async ({ id }) => this.tell({ type: "audioTrack", id }),
    renew: async ({ load, from, to }) => { if (load === this.load && this.stream) this.server().renew(this.stream, from, to); },
    statistics: async () => {
      if (!this.host) return {};
      const id = ++this.asked;
      return (await new Promise<HostStatistics | null>((resolve) => {
        this.questions.set(id, resolve);
        this.tell({ type: "statistics", id });
      })) ?? {};
    },
    preload: async ({ session: headers, urls }) => ({ bytes: await this.server().preload(headers, urls) }),
    cacheSize: async () => ({ bytes: await this.server().cacheSize() }),
    clearCache: () => this.server().clearCache(),
  } satisfies Partial<NativePlayer>;
}

export function registerMpvPlayer(page: () => WebContents | null): void {
  if (!isMpvAvailable()) return;
  const player = new MpvPlayer(page);
  ipcMain.handle(IPC.playerNative, (event, name: string, options: unknown) => {
    if (event.sender !== page() || !Object.hasOwn(player.calls, name)) throw new Error("no such call");
    return player.calls[name as keyof typeof player.calls](options as never);
  });
  app.on("web-contents-created", (_event, contents) => {
    const isPage = () => contents === page();
    contents.on("did-start-navigation", (details) => { if (details.isMainFrame && !details.isSameDocument && isPage()) player.release(); });
    contents.on("render-process-gone", () => { if (isPage()) player.release(); });
    contents.once("destroyed", () => { if (!page()) player.release(); });
  });
  app.on("will-quit", () => player.shutdown());
}
