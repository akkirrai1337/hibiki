import { useCallback, useEffect, useRef, useState, type RefObject } from "react";

export function useSeekBar({ videoRef, duration, setCurrentTime, onSeekStart, onSeekEnd }: {
  videoRef: RefObject<HTMLVideoElement | null>;
  duration: number;
  setCurrentTime: (seconds: number) => void;
  onSeekStart?: () => void;
  /** Let go of the bar: where the playback was before, and where it is now. */
  onSeekEnd?: (from: number, to: number) => void;
}) {
  const seekBarRef = useRef<HTMLDivElement>(null);
  const [seeking, setSeeking] = useState(false);
  const fromRef = useRef(0);
  const activePointer = useRef<number | null>(null);
  const onSeekEndRef = useRef(onSeekEnd);
  onSeekEndRef.current = onSeekEnd;
  const [hoverRatio, setHoverRatio] = useState<number | null>(null);
  const ratioFromClientX = useCallback((clientX: number) => {
    const bar = seekBarRef.current;
    if (!bar) return 0;
    const rect = bar.getBoundingClientRect();
    return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
  }, []);

  const seekToClientX = useCallback((clientX: number) => {
    const video = videoRef.current;
    if (!video || !duration) return;
    const ratio = ratioFromClientX(clientX);
    video.currentTime = ratio * duration;
    setCurrentTime(ratio * duration);
    setHoverRatio(ratio);
  }, [duration, ratioFromClientX, setCurrentTime, videoRef]);

  const onSeekPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0 || activePointer.current !== null || !videoRef.current || !duration) return;
    e.stopPropagation();
    onSeekStart?.();
    activePointer.current = e.pointerId;
    setSeeking(true);
    fromRef.current = videoRef.current?.currentTime ?? 0;
    seekToClientX(e.clientX);
  };
  useEffect(() => {
    if (!seeking) return;
    const onMove = (e: PointerEvent) => {
      if (e.pointerId === activePointer.current) seekToClientX(e.clientX);
    };
    const finish = (e: PointerEvent) => {
      if (e.pointerId !== activePointer.current) return;
      activePointer.current = null;
      setSeeking(false);
      if (e.type === "pointercancel") setHoverRatio(null);
      const video = videoRef.current;
      if (video && duration) onSeekEndRef.current?.(fromRef.current, video.currentTime);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
    };
  }, [seeking, seekToClientX, videoRef, duration]);

  const onSeekAreaMouseMove = (e: React.MouseEvent) => setHoverRatio(ratioFromClientX(e.clientX));
  const onSeekAreaMouseLeave = () => { if (!seeking) setHoverRatio(null); };
  return { seekBarRef, seeking, hoverRatio, onSeekPointerDown, onSeekAreaMouseMove, onSeekAreaMouseLeave };
}
