import { cn } from "@/lib/cn";

/**
 * The pill used for a category, a service or any other filter: the library's own look, shared so
 * every list screen reads the same. `icon` is an element, not a component type, so a service can
 * pass its logo and a category a lucide icon.
 */
export function FilterChip({
  active,
  onClick,
  label,
  count,
  icon,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
  count?: number;
  icon?: React.ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      className={cn(
        "flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors mobile:shrink-0 mobile:rounded-full mobile:px-3.5 mobile:py-2",
        active ? "bg-accent text-accent-fg" : "bg-text/[.05] text-muted hover:bg-text/[.08] hover:text-text",
      )}
    >
      {icon}
      {label}
      {count != null && <span className={cn("text-xs", active ? "text-accent-fg/70" : "text-muted")}>{count}</span>}
    </button>
  );
}
