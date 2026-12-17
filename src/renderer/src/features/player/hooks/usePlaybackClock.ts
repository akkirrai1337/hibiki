import { useCallback, useLayoutEffect, useRef, useState } from "react";

/** Playback events keep tracking progress even when the controls have nothing to paint. */
export function usePlaybackClock(visible: boolean) {
  const observing = useRef(visible);
  const latest = useRef({ time: 0, buffered: 0 });
  const [currentTime, setCurrentTime] = useState(0);
  const [buffered, setBuffered] = useState(0);

  useLayoutEffect(() => {
    observing.current = visible;
    if (visible) {
      setCurrentTime(latest.current.time);
      setBuffered(latest.current.buffered);
    }
  }, [visible]);

  const updateTime = useCallback((seconds: number) => {
    latest.current.time = seconds;
    if (observing.current) setCurrentTime(seconds);
  }, []);
  const updateBuffered = useCallback((seconds: number) => {
    latest.current.buffered = seconds;
    if (observing.current) setBuffered(seconds);
  }, []);

  return { currentTime, buffered, updateTime, updateBuffered };
}
