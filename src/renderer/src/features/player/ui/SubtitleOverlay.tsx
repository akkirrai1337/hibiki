import { useTranslation } from "react-i18next";
import type { RefObject } from "react";
import type { SubtitleStyle } from "@/lib/subtitleStyle";
import { subtitleBoxStyle } from "@/lib/subtitleStyle";
import { cn } from "@/lib/cn";

export interface SubtitleOverlayProps {
  activeSubtitleLines: string[];
  draggingSubtitle: { y: number; x: number; } | null;
  subtitleBottom: number;
  onSubtitleDragStart: (e: React.PointerEvent) => void;
  onSubtitleDragMove: (e: React.PointerEvent) => void;
  onSubtitleDragEnd: (e: React.PointerEvent) => void;
  subtitleStyle: SubtitleStyle;
  subtitleOffsetX: number;
  draggedLinesRef: RefObject<string[]>;
}

export function SubtitleOverlay({ activeSubtitleLines, draggingSubtitle, subtitleBottom, onSubtitleDragStart, onSubtitleDragMove, onSubtitleDragEnd, subtitleStyle, subtitleOffsetX, draggedLinesRef }: SubtitleOverlayProps) {
  const { t } = useTranslation();
  return (
    <>
      {/* Rendered by hand from the "hidden" TextTrack's own cues (see the cuechange effect above),
          not the browser's built-in subtitle box - that one is always flush against the video's
          bottom edge, which is exactly what put it underneath this app's own controls bar in the
          first place, and native rendering has no drag handle to fix that with. No z-index on purpose:
          it sits under the controls bar and every other piece of player UI, which come later in the
          DOM. `bottom` and the horizontal shift are player preferences (see playerPrefsStore), dragged live via the pointer handlers on the
          box itself and only committed to the store on release. */}
      {(activeSubtitleLines.length > 0 || draggingSubtitle) && (
        <div
          data-subtitles
          // Above the bars (z-[6]) so the box can always be taken hold of; it stays clear of their
          // buttons by rising over them (subtitleBottom) rather than by sitting underneath.
          className={cn("pointer-events-none absolute inset-x-0 z-[7] flex justify-center px-6", !draggingSubtitle && "transition-[bottom] duration-300")}
          style={{ bottom: subtitleBottom }}
        >
          <div
            onPointerDown={onSubtitleDragStart}
            onPointerMove={onSubtitleDragMove}
            onPointerUp={onSubtitleDragEnd}
            onPointerCancel={onSubtitleDragEnd}
            onLostPointerCapture={onSubtitleDragEnd}
            // A finger held still is a long press to Android, which opens a context menu and cancels
            // the pointer - the drag stopped before the finger had moved at all.
            onContextMenu={(e) => e.preventDefault()}
            onClick={(e) => e.stopPropagation()}
            title={t("watch.subtitles.dragHint")}
            style={{ ...subtitleBoxStyle(subtitleStyle), transform: `translateX(${draggingSubtitle?.x ?? subtitleOffsetX}px)` }}
            className={cn(
              "pointer-events-auto max-w-[85%] cursor-grab touch-none select-none whitespace-pre-line rounded-md px-3 py-1.5 text-center font-medium leading-snug shadow-lg active:cursor-grabbing",
              draggingSubtitle && "ring-1 ring-white/40",
            )}
          >
            {(activeSubtitleLines.length > 0 ? activeSubtitleLines : draggedLinesRef.current).join("\n")}
          </div>
        </div>
      )}
    </>
  );
}
