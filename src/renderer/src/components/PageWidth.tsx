import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { useUiStore } from "@/stores/uiStore";

/**
 * The main column of a page. With Settings > Desktop's "Centre pages on wide screens" on the
 * content stops at a readable width and centres in the window; off (the default), it fills it.
 * The page's own background stays on the outer element - only the content is bounded.
 */
export function PageWidth({ children, className }: { children: ReactNode; className?: string }) {
  const centered = useUiStore((s) => s.centeredLayout);
  return <div className={cn("w-full", centered && "mx-auto max-w-[1400px]", className)}>{children}</div>;
}
