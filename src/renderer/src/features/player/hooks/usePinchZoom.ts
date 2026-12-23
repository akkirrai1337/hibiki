// The phone's pinch (lib/pinchZoom): fingers a little apart fill the screen, well apart zoom in under
// the fingers, together go back. The picture is followed directly on the <video>'s style while the
// fingers move (no React state per touchmove); the fill choice is kept in the player prefs.
import { useCallback, useEffect, useRef, useState, type RefObject, type TouchList, type TouchEvent } from "react";
import { FILL_VIEW, FIT_VIEW, pinchView, type ZoomView } from "@/lib/pinchZoom";
import { barsCropScale, readBars, type Bars } from "@/lib/letterbox";
import { isMobile } from "@/lib/mobile";
import { nativeVideoOf, showView } from "../source/nativeVideo";
import { usePlayerPrefsStore } from "@/stores/playerPrefsStore";

export interface PinchZoomInput {
  videoRef: RefObject<HTMLVideoElement | null>;
  containerRef: RefObject<HTMLDivElement | null>;
  /** The stream's address: a new episode ends a zoom. */
  linkUrl: string | undefined;
  /** The first finger's press would otherwise go on to a hold-to-2x. */
  endPointerHold: () => void;
}

export function usePinchZoom({ videoRef, containerRef, linkUrl, endPointerHold }: PinchZoomInput) {
  // --- the phone's pinch (lib/pinchZoom): fingers a little apart fill the screen with the picture
  // (cropped at the edges), well apart zoom in under the fingers, together go back - as in YouTube,
  // and a little past it. Filled or not is kept between episodes; a zoom is for the moment, so it
  // ends with the episode. Followed directly on the <video>'s style while the fingers move, not
  // through React state - this component is far too big to re-render on every touchmove.
  const videoFill = usePlayerPrefsStore((s) => s.videoFill);
  const setVideoFill = usePlayerPrefsStore((s) => s.setVideoFill);
  const zoomViewRef = useRef<ZoomView>(videoFill ? FILL_VIEW : FIT_VIEW);
  const pinchRef = useRef<{ startDistance: number; startMid: { x: number; y: number }; base: ZoomView } | null>(null);
  const [zoomNotice, setZoomNotice] = useState<{ kind: "fill" | "fit" | "zoom"; scale: number; id: number } | null>(null);
  useEffect(() => {
    if (!zoomNotice) return;
    const timer = setTimeout(() => setZoomNotice(null), 1200);
    return () => clearTimeout(timer);
  }, [zoomNotice]);
  // Bars baked into the video (lib/letterbox), as a scale on top of the fill - read from frames while
  // filled, until two readings a few seconds apart agree.
  const barsCropRef = useRef(1);
  const showZoomView = useCallback((view: ZoomView) => {
    zoomViewRef.current = view;
    const video = videoRef.current;
    const box = containerRef.current;
    if (video) showView(video, view, barsCropRef.current, { width: box?.clientWidth ?? 0, height: box?.clientHeight ?? 0 });
  }, []);
  useEffect(() => {
    barsCropRef.current = 1;
    showZoomView(zoomViewRef.current);
    if (!isMobile || !videoFill) return;
    let stopped = false;
    let previous: Bars | null = null;
    const interval = window.setInterval(() => {
      const video = videoRef.current;
      if (!video || video.paused) return;
      const native = nativeVideoOf(video);
      if (native) void native.readBars().then((bars) => { if (!stopped) take(video, bars); }, () => undefined);
      else take(video, readBars(video));
    }, 2500);
    const take = (video: HTMLVideoElement, bars: Bars | null) => {
      const box = containerRef.current;
      if (!bars || !box) return;
      const agreed = previous && Math.abs(previous.x - bars.x) < 0.006 && Math.abs(previous.y - bars.y) < 0.006;
      previous = bars;
      if (!agreed) return;
      barsCropRef.current = barsCropScale(bars, video.videoWidth, video.videoHeight, box.clientWidth, box.clientHeight);
      showZoomView(zoomViewRef.current);
      window.clearInterval(interval);
    };
    return () => { stopped = true; window.clearInterval(interval); };
  }, [linkUrl, videoFill, showZoomView]);
  // A new episode, or the screen turning: back to plain fill (or fit), no zoom left over.
  useEffect(() => {
    showZoomView(usePlayerPrefsStore.getState().videoFill ? FILL_VIEW : FIT_VIEW);
    const onResize = () => { if (zoomViewRef.current.scale > 1) showZoomView(FILL_VIEW); };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [linkUrl, showZoomView]);
  const touchDistance = (touches: TouchList) => Math.hypot(touches[0].clientX - touches[1].clientX, touches[0].clientY - touches[1].clientY);
  // The point between the two fingers, from the player's centre.
  const touchMid = (touches: TouchList) => {
    const box = containerRef.current?.getBoundingClientRect();
    const cx = box ? box.left + box.width / 2 : 0;
    const cy = box ? box.top + box.height / 2 : 0;
    return { x: (touches[0].clientX + touches[1].clientX) / 2 - cx, y: (touches[0].clientY + touches[1].clientY) / 2 - cy };
  };
  const onPinchStart = (e: TouchEvent) => {
    if (e.touches.length !== 2) return;
    pinchRef.current = { startDistance: touchDistance(e.touches), startMid: touchMid(e.touches), base: zoomViewRef.current };
    // The first finger's press would otherwise go on to a hold-to-2x.
    endPointerHold();
  };
  const onPinchMove = (e: TouchEvent) => {
    const pinch = pinchRef.current;
    const box = containerRef.current;
    if (!pinch || !box || e.touches.length !== 2 || pinch.startDistance <= 0) return;
    const previous = zoomViewRef.current;
    const view = pinchView(pinch.base, touchDistance(e.touches) / pinch.startDistance, pinch.startMid, touchMid(e.touches), box.clientWidth, box.clientHeight, barsCropRef.current);
    showZoomView(view);
    if (view.fill !== previous.fill) setVideoFill(view.fill);
    const kind = !view.fill ? "fit" : view.scale > 1 ? "zoom" : "fill";
    const previousKind = !previous.fill ? "fit" : previous.scale > 1 ? "zoom" : "fill";
    // The chip says what it became, and while zooming how far - a tenth at a time, not every move.
    if (kind !== previousKind || (kind === "zoom" && Math.round(view.scale * 10) !== Math.round(previous.scale * 10))) {
      setZoomNotice((notice) => ({ kind, scale: view.scale, id: notice && kind === "zoom" && notice.kind === "zoom" ? notice.id : Date.now() }));
    }
  };
  const onPinchEnd = (e: TouchEvent) => {
    if (e.touches.length < 2) pinchRef.current = null;
  };
  // The same switch from a button: fill or fit, any zoom dropped, and the chip says which.
  const toggleFill = () => {
    const fill = !usePlayerPrefsStore.getState().videoFill;
    showZoomView(fill ? FILL_VIEW : FIT_VIEW);
    setVideoFill(fill);
    setZoomNotice({ kind: fill ? "fill" : "fit", scale: 1, id: Date.now() });
  };
  return { videoFill, zoomNotice, onPinchStart, onPinchMove, onPinchEnd, toggleFill };
}
