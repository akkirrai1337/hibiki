// Appearance pickers: theme, accent and background swatches, and the native color inputs behind them.
import { useEffect, useRef } from "react";
import { Ban, Check, Sun } from "lucide-react";
import { cn } from "@/lib/cn";

export function ThemeOption({ active, icon: Icon, label, onClick }: { active: boolean; icon: typeof Sun; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-semibold transition-colors",
        active ? "bg-accent text-accent-fg" : "text-muted hover:text-text",
      )}
    >
      <Icon className="h-3.5 w-3.5" strokeWidth={2} />
      {label}
    </button>
  );
}

// One round swatch per preset, Discord-picker style - the active one gets a checkmark instead of
// just a ring, since a ring around a small circle this size reads ambiguously (is it hover, focus,
// or "selected"?) while a checkmark can only ever mean one thing.
export function AccentSwatch({ color, active, onClick }: { color: string; active: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={color}
      style={{ backgroundColor: color }}
      className={cn(
        "flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-border transition-transform hover:scale-110",
        active && "ring-2 ring-offset-2 ring-offset-bg",
      )}
    >
      {active && <Check className="h-3.5 w-3.5 text-white drop-shadow" strokeWidth={3} style={{ color: accentForegroundColor(color) }} />}
    </button>
  );
}

// Plain black/white (not the app's own accent-fg CSS var, which only tracks the *currently
// applied* accent) - each swatch needs its own checkmark contrast computed against its own color,
// including the seven presets that aren't the active accent at all.
function accentForegroundColor(hex: string): string {
  const int = Number.parseInt(hex.slice(1), 16);
  const r = (int >> 16) & 255, g = (int >> 8) & 255, b = int & 255;
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return luminance > 140 ? "#1d0c15" : "#ffffff";
}

// A square swatch (not round, unlike AccentSwatch) - a gradient reads better filling a bigger flat
// area than it does packed into a small circle, and the shape difference also makes "this row
// picks a whole background theme" visually distinct from "that row above picks one accent color".
// The `null` (no theme) option renders as a plain checkerboard-free empty square with a label
// instead of a swatch of its own, since there's no single color/gradient standing in for "off".
export function BackgroundThemeSwatch({ gradient, active, onClick, label, icon: Icon = Ban }: { gradient?: string; active: boolean; onClick: () => void; label?: string; icon?: typeof Ban }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      style={gradient ? { backgroundImage: gradient } : undefined}
      className={cn(
        "flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border transition-transform hover:scale-105",
        gradient ? "border-transparent" : "border-dashed border-border bg-text/[.04] text-muted",
        active && "ring-2 ring-accent ring-offset-2 ring-offset-bg",
      )}
    >
      {!gradient && <Icon className="h-3.5 w-3.5" strokeWidth={2} />}
      {active && gradient && <Check className="h-4 w-4 text-white drop-shadow" strokeWidth={3} />}
    </button>
  );
}

// Same overlay-input trick as CustomAccentInput below - a real native color <input>, invisible and
// on top of the swatch it visually stands in for, kept as its own component only because it also
// needs a `label` for the swatch's `title` and CustomAccentInput doesn't.
export function GradientStopSwatch({ value, onCommit, label }: { value: string; onCommit: (color: string) => void; label: string }) {
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (inputRef.current) inputRef.current.value = value;
  }, [value]);
  return (
    <label
      className="relative flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full border border-border transition-transform hover:scale-110"
      style={{ backgroundColor: value }}
      title={label}
    >
      <input
        ref={inputRef}
        type="color"
        defaultValue={value}
        onChange={(e) => onCommit(e.target.value)}
        className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
      />
    </label>
  );
}

// Used to stream every drag-time `input` tick straight into --color-accent for a live preview
// (see GradientStopSwatch's own comment on why that mattered for a color like this one, applied
// broadly across the whole UI, but not for a single gradient stop). Dropped: the OS color-picker
// popup's own drag cursor turned laggy and stuttery under that traffic, because every tick forced
// a style recalculation across every accent-colored element in the app on top of whatever the
// picker popup itself was already doing to track the pointer. Only the final color, from the
// native `change` event that fires once the picker closes, is worth the cost now.
export function CustomAccentInput({ value, onCommit }: { value: string; onCommit: (color: string) => void }) {
  const inputRef = useRef<HTMLInputElement>(null);

  // Keeps the swatch in sync when the color changes from elsewhere (a preset click) without ever
  // recreating the element - a stable element (not `key={value}`) matters here because the OS/
  // Chromium picker popup can still be open when a commit happens (a preset click while it's open,
  // or the picker itself firing an intermediate `change`), and remounting would leave it bound to
  // a destroyed DOM node.
  useEffect(() => {
    if (inputRef.current) inputRef.current.value = value;
  }, [value]);

  return (
    <input
      ref={inputRef}
      type="color"
      defaultValue={value}
      onChange={(e) => onCommit(e.target.value)}
      className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
    />
  );
}
