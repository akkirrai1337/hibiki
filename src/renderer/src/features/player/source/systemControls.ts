// The media keys, the system's media panel and the picture in picture window's buttons (useMediaSession)
// belong to whoever Chromium hears playing. With mpv on Windows the sound does not go through the page, so
// a silent sound of its own plays along with it and stands for the episode there.

/** Shorter ones Chromium takes for a notification's, which gets no media keys. */
const SECONDS = 10;
const RATE = 8000;

function silence(): string {
  const data = SECONDS * RATE;
  const bytes = new Uint8Array(44 + data).fill(128, 44);
  const view = new DataView(bytes.buffer);
  const text = (at: number, value: string) => { for (let i = 0; i < value.length; i++) bytes[at + i] = value.charCodeAt(i); };
  text(0, "RIFF");
  view.setUint32(4, 36 + data, true);
  text(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, RATE, true);
  view.setUint32(28, RATE, true);
  view.setUint16(32, 1, true);
  view.setUint16(34, 8, true);
  text(36, "data");
  view.setUint32(40, data, true);
  return URL.createObjectURL(new Blob([bytes], { type: "audio/wav" }));
}

let sound: HTMLAudioElement | null = null;
let holders = 0;

export interface SystemControls {
  update(state: { paused: boolean; position: number; duration: number; speed: number }): void;
  release(): void;
}

export function holdSystemControls(): SystemControls {
  const session = navigator.mediaSession as MediaSession | undefined;
  const audio = (sound ??= Object.assign(new Audio(silence()), { loop: true }));
  let paused: boolean | null = null;
  let told = { position: NaN, duration: NaN, speed: NaN, at: 0 };
  holders++;
  return {
    update(state) {
      if (state.paused !== paused) {
        paused = state.paused;
        if (paused) audio.pause();
        else void audio.play().catch(() => undefined);
        if (session) session.playbackState = paused ? "paused" : "playing";
        told.at = -Infinity;
      }
      // The system counts on by itself: told again only after a jump.
      const { position, duration, speed } = state;
      const expected = told.position + (paused ? 0 : ((performance.now() - told.at) / 1000) * told.speed);
      if (!session?.setPositionState || !(duration > 0) || (duration === told.duration && speed === told.speed && Math.abs(position - expected) < 1)) return;
      told = { position, duration, speed, at: performance.now() };
      session.setPositionState({ duration, playbackRate: speed, position: Math.min(Math.max(0, position), duration) });
    },
    release() {
      if (--holders > 0) return;
      audio.pause();
      if (!session) return;
      session.playbackState = "none";
      session.setPositionState?.();
    },
  };
}
