// The "continue watching" frame: the playing video's own decoded pixels drawn to a small canvas, as
// the desktop main process does, never a screenshot with the controls on it. Streams go through the
// same-origin /_hibiki/stream route, so the canvas stays readable; a video that still taints it keeps
// the previous thumbnail. useThumbnailCapture asks for one every few seconds while a video plays.
//
// Drawing the video into a canvas and encoding it on the page read its pixels back from the GPU on the
// main thread: 17-38 ms each time, a stall of the player's controls and of any animation on screen.
// Here only the frame is grabbed (createImageBitmap, which does not block); drawing it at thumbnail
// size and encoding go to a worker. Same size, same JPEG quality as before.

import { HibikiMpv } from "./native";

const THUMBNAIL_WIDTH = 400;

let worker: Worker | null = null;
let nextId = 0;
const waiting = new Map<number, (dataUrl: string | null) => void>();

function captureWorker(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL("./frameCaptureWorker.ts", import.meta.url), { type: "module" });
  worker.onmessage = (event: MessageEvent<{ id: number; dataUrl: string | null }>) => {
    waiting.get(event.data.id)?.(event.data.dataUrl);
    waiting.delete(event.data.id);
  };
  return worker;
}

function playingVideos(): HTMLVideoElement[] {
  return [...document.querySelectorAll("video")]
    .filter((v) => v.readyState >= 2 && v.videoWidth && v.videoHeight && !v.seeking && v.getClientRects().length)
    .sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight);
}

function thumbnailHeight(video: HTMLVideoElement): number {
  return Math.max(1, Math.round((THUMBNAIL_WIDTH * video.videoHeight) / video.videoWidth));
}

/** On the main thread: where a worker with OffscreenCanvas is not available. */
function captureHere(video: HTMLVideoElement): string | null {
  const canvas = document.createElement("canvas");
  canvas.width = THUMBNAIL_WIDTH;
  canvas.height = thumbnailHeight(video);
  const context = canvas.getContext("2d");
  if (!context) return null;
  context.drawImage(video, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.8);
}

async function captureInWorker(video: HTMLVideoElement): Promise<string | null> {
  const frame = await createImageBitmap(video);
  const id = nextId++;
  return new Promise((resolve) => {
    waiting.set(id, resolve);
    captureWorker().postMessage({ id, frame, width: THUMBNAIL_WIDTH, height: thumbnailHeight(video) }, [frame]);
  });
}

/** A JPEG data URL of the largest video on screen, or null when none can be read. */
export async function captureVideoFrame(): Promise<string | null> {
  // mpv has the picture (features/player/source/nativeVideo.ts): it is not on the page to be drawn.
  if (document.querySelector("video[data-native-player]")) return (await HibikiMpv.capture({ width: THUMBNAIL_WIDTH })).dataUrl ?? null;
  const offThread = typeof OffscreenCanvas !== "undefined" && typeof createImageBitmap === "function";
  for (const video of playingVideos()) {
    try {
      const dataUrl = offThread ? await captureInWorker(video) : captureHere(video);
      if (dataUrl) return dataUrl;
    } catch { /* Cross-origin or protected video. */ }
  }
  return null;
}
