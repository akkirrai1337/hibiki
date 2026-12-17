// Small pieces the sources page shares: its toolbar button, a source's icon and a section's title.
import { Radio } from "lucide-react";

export function SourceIcon({ url }: { url?: string | null }) {
  return (
    <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-text/6">
      {url ? <img src={url} alt="" loading="lazy" className="h-full w-full object-cover" /> : <Radio className="h-4 w-4 text-muted" strokeWidth={1.75} />}
    </div>
  );
}

export function SectionHeader({ title, action }: { title: string; action?: React.ReactNode }) {
  return (
    <div className="mb-2.5 flex min-h-8 items-center justify-between gap-3">
      <h2 className="text-sm font-bold text-text">{title}</h2>
      {action}
    </div>
  );
}

export function ToolbarButton({ onClick, label, children }: { onClick: () => void; label: string; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      aria-label={label}
      title={label}
      className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-muted transition-colors hover:bg-text/6 hover:text-text"
    >
      {children}
    </button>
  );
}
