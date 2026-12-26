// mpv (HibikiMpvPlugin.kt) as the page's player takes it: one plugin listener for the whole session,
// handed on to whoever is playing.
import type { NativePlayer, NativePlayerEvent } from "@shared/nativePlayer";
import { HibikiMpv } from "./native";

export function androidNativePlayer(): NativePlayer {
  const listeners = new Set<(event: NativePlayerEvent) => void>();
  // oxlint-disable-next-line unicorn/no-useless-spread -- a copy: a listener may add or remove others meanwhile
  void HibikiMpv.addListener("mpv", (event) => { for (const listener of [...listeners]) listener(event); });
  return {
    load: (options) => HibikiMpv.load(options),
    stop: (options) => HibikiMpv.stop(options),
    setPaused: (options) => HibikiMpv.setPaused(options),
    seek: (options) => HibikiMpv.seek(options),
    setSpeed: (options) => HibikiMpv.setSpeed(options),
    setVolume: (options) => HibikiMpv.setVolume(options),
    setStableVolume: (options) => HibikiMpv.setStableVolume(options),
    setBuffer: (options) => HibikiMpv.setBuffer(options),
    setAudioTrack: (options) => HibikiMpv.setAudioTrack(options),
    setView: (options) => HibikiMpv.setView(options),
    renew: (options) => HibikiMpv.renew(options),
    statistics: () => HibikiMpv.statistics(),
    capture: (options) => HibikiMpv.capture(options),
    preload: (options) => HibikiMpv.preload(options),
    cacheSize: () => HibikiMpv.cacheSize(),
    clearCache: () => HibikiMpv.clearCache(),
    onEvent: (callback) => {
      listeners.add(callback);
      return () => void listeners.delete(callback);
    },
  };
}
