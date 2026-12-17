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

// Every swatch - accent, background, custom - is the same circle with the same mark when picked: a
// ring around it plus a checkmark (a ring alone reads as hover or focus on something this small).
const SWATCH = "flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-transform hover:scale-110";
const SWATCH_ACTIVE = "ring-2 ring-text/80 ring-offset-2 ring-offset-[rgb(var(--color-bg))]";

/** Between the presets and the "your own" swatch at the end of a row. */
export function SwatchDivider() {
  return <span aria-hidden className="mx-0.5 h-5 w-px bg-text/12" />;
}

export function AccentSwatch({ color, label, active, onClick }: { color: string; label?: string; active: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={label ?? color}
      aria-label={label ?? color}
      aria-pressed={active}
      style={{ backgroundColor: color }}
      className={cn(SWATCH, "shadow-[inset_0_0_0_1px_rgb(var(--color-text)/0.14)]", active && SWATCH_ACTIVE)}
    >
      {active && <Check className="h-3.5 w-3.5 text-white [filter:drop-shadow(0_1px_2px_rgb(0_0_0/0.1))_drop-shadow(0_1px_1px_rgb(0_0_0/0.06))]" strokeWidth={3} style={{ color: accentForegroundColor(color) }} />}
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

// The same circle as AccentSwatch, filled with the gradient. "None" and a custom gradient not
// picked yet have no fill: a dashed circle with an icon stands in for them.
export function BackgroundThemeSwatch({ gradient, active, onClick, label, icon: Icon = Ban }: { gradient?: string; active: boolean; onClick: () => void; label?: string; icon?: typeof Ban }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      aria-label={label}
      aria-pressed={active}
      style={gradient ? { backgroundImage: gradient } : undefined}
      className={cn(
        SWATCH,
        gradient ? "shadow-[inset_0_0_0_1px_rgb(var(--color-text)/0.14)]" : "border-[1.5px] border-dashed border-text/25 text-muted hover:border-text/50 hover:text-text",
        active && SWATCH_ACTIVE,
      )}
    >
      {!gradient && <Icon className="h-3.5 w-3.5" strokeWidth={2.25} />}
      {active && gradient && <Check className="h-3.5 w-3.5 text-white [filter:drop-shadow(0_1px_2px_rgb(0_0_0/0.1))_drop-shadow(0_1px_1px_rgb(0_0_0/0.06))]" strokeWidth={3} />}
    </button>
  );
}

/**
 * Desktop: a theme to pick, shown as a small picture of the app in it - with the accent and the
 * background gradient picked below, so the three choices are seen together.
 */
export function ThemeCard({ mode, active, icon: Icon, label, backgroundGradient, onClick, expanded = false }: {
  mode: "dark" | "light";
  active: boolean;
  icon: typeof Sun;
  label: string;
  backgroundGradient?: string;
  onClick: () => void;
  expanded?: boolean;
}) {
  const dark = mode === "dark";
  const ink = dark ? "255 255 255" : "24 24 27";
  return (
    <button
      type="button"
      role="radio"
      aria-checked={active}
      onClick={onClick}
      className={cn(
        "group overflow-hidden rounded-xl border text-left transition-[border-color,box-shadow]",
        expanded && "rounded-2xl bg-surface",
        active ? "border-transparent ring-2 ring-accent" : "border-border hover:border-text/25",
      )}
    >
      <div aria-hidden className={cn("relative overflow-hidden", expanded ? "h-28 sm:h-44" : "h-[92px]")} style={{ backgroundColor: dark ? "#0c0c0f" : "#fafafb" }}>
        {backgroundGradient && <div className="absolute inset-0 opacity-30" style={{ backgroundImage: backgroundGradient }} />}
        <div className={cn("absolute inset-y-0 left-0 flex w-7 flex-col items-center gap-1.5 pt-3", expanded && "sm:inset-y-4 sm:left-4 sm:w-9 sm:gap-2 sm:pt-4")} style={{ borderRight: `1px solid rgb(${ink} / .08)` }}>
          <span className="h-3.5 w-3.5 rounded-sm" style={{ backgroundColor: "rgb(var(--color-accent) / .3)" }} />
          <span className="h-3.5 w-3.5 rounded-sm" style={{ backgroundColor: `rgb(${ink} / .1)` }} />
          <span className="h-3.5 w-3.5 rounded-sm" style={{ backgroundColor: `rgb(${ink} / .1)` }} />
        </div>
        <div className={cn("absolute inset-y-0 left-7 right-0 px-3 pt-3", expanded && "sm:inset-y-4 sm:left-13 sm:right-4 sm:rounded-xl sm:bg-[rgb(var(--preview-ink)/.04)] sm:px-5 sm:pt-4")} style={{ ["--preview-ink" as string]: ink }}>
          <span className="block h-2 w-3/5 rounded-full" style={{ backgroundColor: `rgb(${ink} / .8)` }} />
          <span className="mt-1.5 block h-1.5 w-4/5 rounded-full" style={{ backgroundColor: `rgb(${ink} / .22)` }} />
          <div className={cn("mt-3 flex gap-1.5", expanded && "sm:mt-4 sm:gap-2")}>
            <span className="h-4 w-12 rounded-full" style={{ backgroundColor: "rgb(var(--color-accent))" }} />
            <span className="h-4 w-9 rounded-full" style={{ boxShadow: `inset 0 0 0 1px rgb(${ink} / .25)` }} />
          </div>
          <div className={cn("mt-2.5 flex gap-1.5", expanded && "sm:mt-4 sm:gap-2")}>
            {[0, 1, 2].map((i) => <span key={i} className={cn("h-7 flex-1 rounded-md", expanded && "sm:h-10")} style={{ backgroundColor: `rgb(${ink} / ${dark ? ".08" : ".07"})`, ...(dark ? {} : { boxShadow: `inset 0 0 0 1px rgb(${ink} / .06)` }) }} />)}
          </div>
        </div>
      </div>
      <div className={cn("flex items-center gap-2.5 border-t border-border px-3.5 py-2.5", expanded && "sm:px-5 sm:py-3.5")}>
        <span className={cn("flex h-4 w-4 shrink-0 items-center justify-center rounded-full border-[1.5px]", active ? "border-accent" : "border-text/30")}>
          {active && <span className="h-2 w-2 rounded-full bg-accent" />}
        </span>
        <span className="text-[13px] font-semibold text-text">{label}</span>
        <Icon className="ml-auto h-3.5 w-3.5 text-muted" strokeWidth={2} />
      </div>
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
      className="relative flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full shadow-[inset_0_0_0_1px_rgb(var(--color-text)/0.14)] transition-transform hover:scale-110"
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
export function CustomAccentInput({ value, onCommit, label }: { value: string; onCommit: (color: string) => void; label?: string }) {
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
      aria-label={label}
      defaultValue={value}
      onChange={(e) => onCommit(e.target.value)}
      className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
    />
  );
}
