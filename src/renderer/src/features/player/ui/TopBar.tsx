import type { ReactNode } from "react";
import { ArrowLeft } from "lucide-react";
import { cn } from "@/lib/cn";
import { isMobile } from "@/lib/mobile";
import { stop } from "../playerUtils";

export interface TopBarProps {
  controlsVisible: boolean;
  stopOnControl: (e: React.SyntheticEvent) => void;
  onBack: () => void;
  title: string;
  episodeLabel: string;
  actions: ReactNode;
}

export function TopBar({ controlsVisible, stopOnControl, onBack, title, episodeLabel, actions }: TopBarProps) {
  return (
    <>
      {/* Top bar: back + title */}
      <div
        className={cn("absolute inset-x-0 top-0 z-6 flex items-center gap-4 bg-linear-to-b from-black/80 to-transparent px-6 pb-10 pt-5 transition-opacity duration-300 mobile:pt-3", controlsVisible ? "opacity-100" : "pointer-events-none opacity-0")}
        style={isMobile ? { paddingLeft: "max(1.25rem, var(--safe-left))", paddingRight: "max(1.25rem, var(--safe-right))" } : undefined}
        onClick={isMobile ? stopOnControl : stop}
      >
        <button onClick={(e) => { stop(e); onBack(); }} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/10 text-white transition-colors hover:bg-white/20">
          <ArrowLeft className="h-[18px] w-[18px]" strokeWidth={2} />
        </button>
        <div className="min-w-0">
          <p className="select-text line-clamp-2 text-base font-bold leading-tight text-white">{title}</p>
          <p className="select-text truncate text-xs text-zinc-300">{episodeLabel}</p>
        </div>
        {isMobile && actions}
      </div>
    </>
  );
}
