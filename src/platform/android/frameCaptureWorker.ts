// Draws a captured video frame at thumbnail size and encodes it as JPEG, off the page's main thread
// (see frameCapture.ts). Reading the pixels back from the GPU and encoding them took 17-38 ms of the
// main thread every few seconds while a video played.
/// <reference lib="webworker" />

interface Request {
  id: number;
  frame: ImageBitmap;
  width: number;
  height: number;
}

self.onmessage = async (event: MessageEvent<Request>) => {
  const { id, frame, width, height } = event.data;
  let dataUrl: string | null = null;
  try {
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext("2d");
    if (context) {
      context.drawImage(frame, 0, 0, width, height);
      const blob = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.8 });
      dataUrl = new FileReaderSync().readAsDataURL(blob);
    }
  } catch {
    // A frame from another origin can't be read back.
  } finally {
    frame.close();
  }
  self.postMessage({ id, dataUrl });
};
