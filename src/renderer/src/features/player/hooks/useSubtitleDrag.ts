// Dragging the subtitle box to where it should sit: live in component state during the gesture,
// committed to the persisted preference once, on pointerup.
import { useRef, useState, type RefObject } from "react";

export function useSubtitleDrag({ containerRef, subtitleOffset, subtitleOffsetX, setSubtitlePosition, activeSubtitleLines }: {
  containerRef: RefObject<HTMLDivElement | null>;
  subtitleOffset: number;
  subtitleOffsetX: number;
  setSubtitlePosition: (y: number, x: number) => void;
  activeSubtitleLines: string[];
}) {
  // Dragged live in component state during the gesture (writing straight to the persisted store on
  // every pointermove would hit localStorage synchronously each time - zustand's persist has no
  // throttling), committed to the real store only once, on pointerup.
  const subtitleDragRef = useRef<{ pointerId: number; startX: number; startY: number; startOffset: number; startOffsetX: number } | null>(null);
  const [draggingSubtitle, setDraggingSubtitle] = useState<{ y: number; x: number } | null>(null);
  // Where the box is drawn right now - above the controls bar while that is up (see subtitleBottom
  // below) - which is where a drag has to start from, or the box would jump on the first move.
  const subtitleBottomRef = useRef(subtitleOffset);
  // The line held when the drag began. A line ends every few seconds, often with a gap before the
  // next one: the box used to unmount right under the finger and the drag died with it. While a
  // drag lasts the box stays, showing the current line or, between lines, the one taken hold of.
  const draggedLinesRef = useRef<string[]>([]);
  const onSubtitleDragStart = (e: React.PointerEvent) => {
    e.stopPropagation();
    // No text selection, no click-through to the picture underneath; the touch side of the same
    // thing is the box's touch-none (a pan the browser claims ends the drag with pointercancel).
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const startOffset = subtitleBottomRef.current;
    subtitleDragRef.current = { pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, startOffset, startOffsetX: subtitleOffsetX };
    setDraggingSubtitle({ y: startOffset, x: subtitleOffsetX });
    draggedLinesRef.current = activeSubtitleLines;
  };
  const onSubtitleDragMove = (e: React.PointerEvent) => {
    const drag = subtitleDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const containerHeight = containerRef.current?.clientHeight ?? 1;
    const containerWidth = containerRef.current?.clientWidth ?? 1;
    // Half of what's left once the box's own width is taken out - it may reach either edge, never
    // leave the player.
    const maxX = Math.max(0, (containerWidth - (e.currentTarget as HTMLElement).offsetWidth) / 2);
    // Screen Y grows downward, `bottom` grows upward - moving the pointer up must increase it.
    setDraggingSubtitle({
      y: Math.min(containerHeight * 0.85, Math.max(0, drag.startOffset + (drag.startY - e.clientY))),
      x: Math.min(maxX, Math.max(-maxX, drag.startOffsetX + (e.clientX - drag.startX))),
    });
  };
  const onSubtitleDragEnd = (e: React.PointerEvent) => {
    const drag = subtitleDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    subtitleDragRef.current = null;
    if (draggingSubtitle) setSubtitlePosition(draggingSubtitle.y, draggingSubtitle.x);
    setDraggingSubtitle(null);
  };
  return { draggingSubtitle, subtitleBottomRef, draggedLinesRef, onSubtitleDragStart, onSubtitleDragMove, onSubtitleDragEnd };
}
