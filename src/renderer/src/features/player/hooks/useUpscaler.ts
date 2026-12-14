// Log scope: player:upscale.
import { useEffect, useRef, useState, type RefObject } from "react";
import type { TFunction } from "i18next";
import type { PlayerLink } from "@shared/types";
import { log } from "@/lib/log";
import { usePlayerPrefsStore } from "@/stores/playerPrefsStore";
import { isWebGpuAvailable, startUpscaler, type UpscalerState } from "../upscaler";

export function useUpscaler({ videoRef, link, t }: { videoRef: RefObject<HTMLVideoElement | null>; link: PlayerLink | undefined; t: TFunction }) {
  // Anime4K over the video (upscaler.ts, its GPU work in a worker): started per stream and per
  // mode, and gone the moment either changes. The plain video plays while it starts; a small badge
  // says so. A device that can't keep up steps down on its own (strong -> light -> off) and says so.
  const upscaleMode = usePlayerPrefsStore((s) => s.upscale);
  const setUpscaleMode = usePlayerPrefsStore((s) => s.setUpscale);
  const upscaleHostRef = useRef<HTMLDivElement>(null);
  const [upscaleState, setUpscaleState] = useState<UpscalerState>("idle");
  const [upscaleNotice, setUpscaleNotice] = useState<string | null>(null);
  useEffect(() => {
    if (!upscaleNotice) return;
    const timer = window.setTimeout(() => setUpscaleNotice(null), 4500);
    return () => window.clearTimeout(timer);
  }, [upscaleNotice]);
  useEffect(() => {
    const video = videoRef.current;
    const host = upscaleHostRef.current;
    if (!video || !host || !link?.url || upscaleMode === "off" || !isWebGpuAvailable()) return;
    const handle = startUpscaler(video, host, upscaleMode, {
      onState: setUpscaleState,
      onTooSlow: () => {
        const next = upscaleMode === "strong" ? "light" : "off";
        setUpscaleNotice(t(next === "light" ? "watch.player.upscaleSteppedLight" : "watch.player.upscaleSteppedOff"));
        setUpscaleMode(next);
      },
      onError: () => setUpscaleNotice(t("watch.player.upscaleFailed")),
      log: (message) => log.info("player:upscale", message),
    });
    return () => {
      handle.stop();
      setUpscaleState("idle");
    };
  }, [link?.url, upscaleMode]);
  return { upscaleHostRef, upscaleState, upscaleNotice };
}
