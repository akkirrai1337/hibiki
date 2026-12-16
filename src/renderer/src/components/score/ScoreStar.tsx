import { Star } from "lucide-react";
import { isMobile } from "@/lib/mobile";
import { cn } from "@/lib/cn";
import filledMask from "./star-filled.png";
import outlineMask from "./star-outline.png";

// The first draw of ten stroked SVGs stalls the Android WebView's Vulkan raster thread.
// Reuse two alpha masks rendered from Lucide Star at 4x (96 px, strokeWidth 2).
export function ScoreStar({ filled, tone }: { filled: boolean; tone: string }) {
  const classes = cn("h-[18px] w-[18px] transition-[color,transform] duration-150 group-hover/star:scale-110 mobile:h-6 mobile:w-6",
    filled ? tone : "text-muted/40");
  if (!isMobile) return <Star className={cn(classes, filled && "fill-current")} strokeWidth={2} />;
  const mask = `url("${filled ? filledMask : outlineMask}") center / contain no-repeat`;
  return <span aria-hidden="true" className={cn(classes, "bg-current")} style={{ mask, WebkitMask: mask }} />;
}
