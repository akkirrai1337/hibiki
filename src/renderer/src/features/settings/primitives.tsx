// The settings page's building blocks: section, row and group cards, toggles, choice rows and sliders.
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronRight, Sun } from "lucide-react";
import { cn } from "@/lib/cn";
import { isMobile } from "@/lib/mobile";
import { BottomSheet, SheetOption } from "@/components/BottomSheet";
import { Switch } from "@/components/Switch";
import { SKIP_TIMER_MAX_SECONDS, SKIP_TIMER_MIN_SECONDS, WATCHED_THRESHOLD_MAX_PERCENT, WATCHED_THRESHOLD_MIN_PERCENT } from "@/stores/playerPrefsStore";
import { SelectDropdown } from "@/components/SelectDropdown";

// One category's worth of rows, spaced apart - no heading of its own: the category rail's own
// label already names it, and repeating that text here just duplicated it right above the content
// it labels.
export function SettingsSection({ children }: { children: React.ReactNode }) {
  return (
    <section className="mb-6 last:mb-0">
      <div className="space-y-3">{children}</div>
    </section>
  );
}

// Every row is its own rounded card, icon-led - same visual unit as a source/extension row elsewhere
// in the app, instead of a bare list item divided from its neighbors by a hairline.
export function SettingsRow({ icon, children }: { icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-3 rounded-2xl border border-border bg-text/[.03] p-4">
      <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-text/[.06] text-muted">{icon}</span>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

// A single bordered card holding several plain on/off settings as compact divided lines instead of
// each one being its own full SettingsRow card - a page-long run of nothing but a switch (Discord,
// autoload, auto-update, ...) read as an Android checkbox list once there were enough of them,
// all that repeated card padding/border adding bulk without adding information density.
export function SettingsGroup({ children }: { children: React.ReactNode }) {
  return <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-text/[.03]">{children}</div>;
}

// One line inside a SettingsGroup - `indent` drops the icon and pushes the text in instead, for a
// toggle that only makes sense as a sub-setting of the one above it (Discord's NSFW toggle under
// Discord itself), so it reads as nested without needing its own icon slot.
export function SettingsToggleRow({ icon, title, hint, checked, onChange, indent }: { icon?: React.ReactNode; title: string; hint: string; checked: boolean; onChange: (value: boolean) => void; indent?: boolean }) {
  return (
    <div className={cn("flex items-center gap-3 px-4 py-3", indent ? "pl-[52px]" : "")}>
      {!indent && <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-text/[.06] text-muted">{icon}</span>}
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-text">{title}</p>
        <p className="mt-0.5 text-xs leading-relaxed text-muted">{hint}</p>
      </div>
      <Switch checked={checked} onChange={onChange} />
    </div>
  );
}

// Same stepper look as SearchFiltersPanel's YearNumberInput (no-spinner input + a stacked
// up/down chevron pair, instead of the browser's own spinner arrows) plus a slider for the same
// value - kept in sync via local text state so a mid-edit "5" or an empty field while typing "12"
// doesn't get clobbered back to the last committed number on every keystroke, only committed
// (blur/Enter/stepper click) once it parses to a number in range.
export function SecondsControl({ label, hint, value, onChange }: { label: string; hint: string; value: number; onChange: (seconds: number) => void }) {
  const { t } = useTranslation();
  return <SliderControl label={label} hint={hint} value={value} min={SKIP_TIMER_MIN_SECONDS} max={SKIP_TIMER_MAX_SECONDS} display={t("common.secondsShort", { count: value })} onChange={onChange} />;
}

export function PercentControl({ label, hint, value, onChange }: { label: string; hint: string; value: number; onChange: (percent: number) => void }) {
  return <SliderControl label={label} hint={hint} value={value} min={WATCHED_THRESHOLD_MIN_PERCENT} max={WATCHED_THRESHOLD_MAX_PERCENT} display={`${value}%`} onChange={onChange} />;
}

// Same active-item language as Sidebar's own NavLink (left accent bar + a soft fill, see
// components/Sidebar.tsx) - reusing that exact visual instead of inventing a second "selected tab"
// style keeps this category rail reading as the same kind of navigation the rest of the app already
// uses, just scoped to this one page instead of the whole app.
export function SettingsCategoryButton({ active, icon: Icon, label, onClick }: { active: boolean; icon: typeof Sun; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "relative flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-[13px] font-medium text-muted transition-colors hover:bg-text/[.05] hover:text-text",
        // Phone: a chip in a row, not a line in a rail.
        "mobile:w-auto mobile:shrink-0 mobile:gap-2 mobile:rounded-full mobile:bg-text/[.05] mobile:px-3.5",
        active && "text-text mobile:text-accent-solid-fg",
      )}
    >
      <span className={cn("absolute -left-3 top-1/2 h-4 w-[3px] -translate-y-1/2 rounded-r-full bg-accent transition-opacity mobile:hidden", active ? "opacity-100" : "opacity-0")} />
      {/* Phone: the picked chip filled with the accent - a faint tint of it was lost on a light page. */}
      {active && <span className="absolute inset-0 rounded-lg bg-text/[.08] mobile:rounded-full mobile:bg-accent-solid" />}
      <span className="relative z-10 shrink-0"><Icon className="h-[17px] w-[17px]" strokeWidth={2} /></span>
      <span className="relative z-10 truncate">{label}</span>
    </button>
  );
}

/** A row of mutually exclusive choices, the active one filled - the same look as data saver's. */
export function ChoiceButtons<T extends string>({ value, options, onChange }: { value: T; options: Array<{ id: T; label: string }>; onChange: (id: T) => void }) {
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2">
      {options.map((option) => (
        <button
          key={option.id}
          onClick={() => onChange(option.id)}
          className={cn(
            "rounded-lg px-3 py-1.5 text-sm font-medium transition-colors",
            value === option.id ? "bg-accent text-accent-fg" : "bg-text/[.05] text-muted hover:bg-text/[.08] hover:text-text",
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

/** A card of ChoiceRows. No overflow clipping: a desktop dropdown opens past the card's edge. */
export function ChoiceGroup({ children }: { children: React.ReactNode }) {
  return <div className="divide-y divide-border rounded-2xl border border-border bg-text/[.03]">{children}</div>;
}

/**
 * A setting with a few exclusive choices, as one line: its name and what it is set to now. On the
 * phone a tap opens the choices in a sheet, with the explanation above them; on desktop the choices
 * are a dropdown beside the name, the explanation under it. Instead of a run of buttons under every
 * setting, which stacked up into a wall on the phone.
 */
export function ChoiceRow<T extends string>({ icon, title, hint, status, value, options, onChange }: {
  icon: React.ReactNode;
  title: string;
  hint: string;
  /** A short live remark (what "auto" is deciding right now), shown under the name. */
  status?: string;
  value: T;
  options: Array<{ id: T; label: string }>;
  onChange: (id: T) => void;
}) {
  const [open, setOpen] = useState(false);
  const current = options.find((option) => option.id === value)?.label ?? "";
  const tile = <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-text/[.06] text-muted">{icon}</span>;
  if (!isMobile) {
    return (
      <div className="flex items-center gap-3 px-4 py-3">
        {tile}
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-text">{title}</p>
          <p className="mt-0.5 text-xs leading-relaxed text-muted">{hint}</p>
          {status && <p className="mt-1 text-xs text-muted">{status}</p>}
        </div>
        <SelectDropdown className="w-44 shrink-0" value={value} placeholder="" options={options} onChange={(id) => onChange(id as T)} />
      </div>
    );
  }
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors first:rounded-t-2xl last:rounded-b-2xl active:bg-text/[.05]">
        {tile}
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold text-text">{title}</span>
          {status && <span className="mt-0.5 block text-xs text-muted">{status}</span>}
        </span>
        <span className="flex shrink-0 items-center gap-1 text-sm text-muted">
          {current}
          <ChevronRight className="h-4 w-4 text-muted/70" strokeWidth={2.25} />
        </span>
      </button>
      <BottomSheet open={open} onClose={() => setOpen(false)} title={title}>
        <p className="px-5 pb-3 text-xs leading-relaxed text-muted">{hint}</p>
        <div className="px-2 pb-2">
          {options.map((option) => (
            <SheetOption
              key={option.id}
              label={option.label}
              selected={option.id === value}
              onClick={() => {
                onChange(option.id);
                setOpen(false);
              }}
            />
          ))}
        </div>
      </BottomSheet>
    </>
  );
}

/**
 * A setting with a range: its value beside the label, and a slider styled to match the app (a thick
 * track filled up to the value and a round thumb). The arrow keys step it one by one.
 */
function SliderControl({ label, hint, value, min, max, display, onChange }: {
  label: string;
  hint: string;
  value: number;
  min: number;
  max: number;
  display: string;
  onChange: (value: number) => void;
}) {
  const fill = max > min ? ((value - min) / (max - min)) * 100 : 0;
  return <div>
    <div className="flex items-baseline justify-between gap-3">
      <p className="text-sm font-semibold text-text">{label}</p>
      <span className="shrink-0 text-sm font-semibold tabular-nums text-text">{display}</span>
    </div>
    <input
      type="range"
      min={min}
      max={max}
      value={value}
      onChange={(e) => onChange(Number(e.target.value))}
      aria-label={label}
      className="range-slider mt-3 w-full"
      style={{ "--fill": `${fill}%` } as React.CSSProperties}
    />
    <p className="mt-2 text-xs leading-relaxed text-muted">{hint}</p>
  </div>;
}
