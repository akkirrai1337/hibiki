// The page's side of mpv on Windows (main/mpv): calls and events by way of the main process, pictures
// straight from mpv's own. Each arrives as a texture of the graphics card and goes into the page's <video>
// as a frame of a live stream, so the card never has to give it up.
import { ipcRenderer, sharedTexture } from "electron";
import { IPC } from "@shared/ipc";
import type { NativePlayer, NativePlayerEvent } from "@shared/nativePlayer";

// What of the page's own this touches: the main process and this share a set of types, without the DOM.
interface VideoElement { srcObject: unknown; play(): Promise<void> }
interface Picture { close(): void }
interface Track { stop(): void }
declare const MediaStream: new (tracks: Track[]) => unknown;
declare const MediaStreamTrackGenerator: new (options: { kind: "video" }) => Track & { writable: { getWriter(): { write(picture: Picture): Promise<void> } } };

interface Frame { slot: number; width: number; height: number; handle: Uint8Array }

/** Set by createWindow (main/index.ts) where mpv is there to be used. */
export const MPV_ARGUMENT = "--hibiki-mpv";

export function mpvPlayer(): NativePlayer | undefined {
  if (!process.argv.includes(MPV_ARGUMENT)) return undefined;
  const call = <K extends keyof NativePlayer>(name: K) => ((options?: unknown) => ipcRenderer.invoke(IPC.playerNative, name, options)) as unknown as NativePlayer[K];

  const listeners = new Set<(event: NativePlayerEvent) => void>();
  // oxlint-disable-next-line unicorn/no-useless-spread -- a copy: a listener may add or remove others meanwhile
  const tell = (event: NativePlayerEvent) => { for (const listener of [...listeners]) listener(event); };
  let load = 0;
  ipcRenderer.on(IPC.playerNativeEvent, (_event, event: NativePlayerEvent) => tell(event));

  let shownIn: VideoElement | null = null;
  let track: Track | null = null;
  let writer: { write(picture: Picture): Promise<void> } | null = null;
  let refusals = 0;
  const show = (frame: Frame, release: () => void) => {
    if (!writer) return release();
    const texture = sharedTexture.subtle.importSharedTexture({
      pixelFormat: "bgra",
      codedSize: { width: frame.width, height: frame.height },
      timestamp: Math.round(performance.now() * 1000),
      colorSpace: { primaries: "bt709", transfer: "srgb", matrix: "rgb", range: "full" },
      handle: { ntHandle: frame.handle as never },
    });
    const picture = texture.getVideoFrame() as Picture;
    texture.release(release);
    writer.write(picture).catch(() => picture.close());
    refusals = 0;
  };
  ipcRenderer.on(IPC.playerNativeFrames, (event) => {
    const [port] = event.ports;
    port.onmessage = ({ data }: { data: Frame }) => {
      const release = () => port.postMessage({ release: data.slot });
      try {
        show(data, release);
      } catch (error) {
        release();
        // One may come too late, of a size that is gone. All of them: this card's pictures can't be shown.
        if (++refusals === 10) tell({ load, type: "error", engine: true, reason: `the picture can't be shown: ${error instanceof Error ? error.message : String(error)}` });
      }
    };
    port.start();
  });

  return {
    attach(video: VideoElement) {
      if (shownIn !== video) {
        if (shownIn) shownIn.srcObject = null;
        track?.stop();
        const generator = new MediaStreamTrackGenerator({ kind: "video" });
        track = generator;
        writer = generator.writable.getWriter();
        shownIn = video;
        video.srcObject = new MediaStream([generator]);
      }
      // It only ever shows what comes: pausing is mpv's.
      void video.play().catch(() => undefined);
      return () => {
        if (shownIn !== video) return;
        shownIn = null;
        writer = null;
        track?.stop();
        track = null;
        video.srcObject = null;
      };
    },
    load: (options) => {
      load = options.load;
      return ipcRenderer.invoke(IPC.playerNative, "load", options);
    },
    stop: call("stop"),
    setPaused: call("setPaused"),
    seek: call("seek"),
    setSpeed: call("setSpeed"),
    setVolume: call("setVolume"),
    setStableVolume: call("setStableVolume"),
    setBuffer: call("setBuffer"),
    setAudioTrack: call("setAudioTrack"),
    // The <video> has the picture: it is zoomed and read there.
    setView: async () => undefined,
    capture: async () => ({}),
    renew: call("renew"),
    statistics: call("statistics"),
    preload: call("preload"),
    cacheSize: call("cacheSize"),
    clearCache: call("clearCache"),
    onEvent: (callback) => {
      listeners.add(callback);
      return () => void listeners.delete(callback);
    },
  };
}
