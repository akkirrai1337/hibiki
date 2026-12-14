import { useLayoutEffect, useRef, useState } from "react";
import { isMobile } from "@/lib/mobile";

export function useBottomBarHeight() {
  // The bottom controls cover the bottom of the picture, which is where subtitles sit by default; while
  // they are up, the subtitles rise above them - readable, and within reach of a finger or the mouse
  // instead of underneath the bar.
  const bottomBarRef = useRef<HTMLDivElement>(null);
  const [bottomBarHeight, setBottomBarHeight] = useState(0);
  useLayoutEffect(() => {
    const bar = bottomBarRef.current;
    if (!bar) return;
    const measure = () => setBottomBarHeight(bar.offsetHeight);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(bar);
    return () => observer.disconnect();
  }, [isMobile]);
  return { bottomBarRef, bottomBarHeight };
}
