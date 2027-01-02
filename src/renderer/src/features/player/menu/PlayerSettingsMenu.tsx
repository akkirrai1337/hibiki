// The in-player settings menu: a drill-down of pages (speed, subtitles, player, quality, ...).
import { useQueries } from "@tanstack/react-query";
import { roughSize, streamSizeQuery } from "@/lib/streamSize";
import type { PlayerLink } from "@shared/types";
import type { TFunction } from "i18next";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  AudioLines,
  AudioWaveform,
  Captions,
  Check,
  ChevronLeft,
  ChevronRight,
  FastForward,
  Gauge,
  Languages,
  Mic,
  MonitorPlay,
  Moon,
  Plus,
  RotateCwSquare,
  SkipForward,
  SlidersHorizontal,
  Sparkles,
  Timer,
  Type,
  Minus,
} from "lucide-react";
import { isGenericDubTitle } from "@/lib/dubTitle";
import {
  DEFAULT_SUBTITLE_STYLE,
  SUBTITLE_BACKGROUNDS,
  SUBTITLE_COLOR_VALUES,
  SUBTITLE_COLORS,
  SUBTITLE_FONTS,
  SUBTITLE_SIZES,
  subtitleBoxStyle,
  type SubtitleStyle,
} from "@/lib/subtitleStyle";
import { formatSubtitleDelay, SUBTITLE_DELAY_STEPS_MS } from "@/lib/subtitleDelay";
import { cn } from "@/lib/cn";
import { PLAYBACK_SPEED_MAX, PLAYBACK_SPEED_MIN, PLAYBACK_SPEED_PRESETS, PLAYBACK_SPEED_STEP, usePlayerPrefsStore, type PlaybackSpeed, type PlayerOrientation } from "@/stores/playerPrefsStore";
import { isMobile } from "@/lib/mobile";
import { QUALITY_LIMITS, useNetworkPrefsStore } from "@/stores/networkPrefsStore";
import { minutesLeft, SLEEP_TIMER_CHOICES, useSleepTimerStore, type SleepTimerChoice } from "../sleepTimer";
import { isWebGpuAvailable, type UpscaleMode } from "../upscaler";

/** The icon in front of a menu row: one size and colour for every row, so the labels line up. */
function RowIcon({ icon: Icon }: { icon: typeof Gauge }) {
  return <Icon className="h-[18px] w-[18px] shrink-0 text-zinc-400" strokeWidth={2} />;
}

function ToggleRow({ icon, label, checked, onChange }: { icon: typeof Gauge; label: string; checked: boolean; onChange: () => void }) {
  // Same fix as Settings' own Switch (routes/settings.tsx) - a border on the track always (a
  // white or black custom accent color otherwise blends into this always-dark player UI just as
  // easily as it does the app's own light/dark surfaces), and bg-accent-fg (not a fixed bg-white)
  // on the knob once checked, since --color-accent-fg is already this app's "contrasts against
  // --color-accent" token - a white accent's track gets a dark knob, everything else keeps the
  // classic white one it always had.
  return <button onClick={onChange} className="flex w-full items-center justify-between gap-3 rounded-lg px-2 py-2 text-left transition-colors hover:bg-white/6 mobile:px-2.5 mobile:py-3">
    <span className="flex min-w-0 items-center gap-2.5">
      <RowIcon icon={icon} />
      <span className="text-sm text-zinc-200 mobile:text-[15px]">{label}</span>
    </span>
    {/* Flow layout + padding, not an absolutely-positioned knob: hand-placed `top`/`translate-x`
        offsets have to be re-derived every time the track's size changes, and the previous pair
        left the knob a pixel low and flush against the right edge when on. Sized to the track's
        content box (h-5 minus a 1px border and 2px padding a side = 14px) it lands centered and
        symmetric on its own - same approach as Settings' own Switch. */}
    <span className={cn("inline-flex h-5 w-9 shrink-0 items-center rounded-full border border-white/15 p-0.5 transition-colors", checked ? "bg-accent" : "bg-white/15")}>
      <span className={cn("h-[14px] w-[14px] rounded-full shadow-sm ring-1 ring-black/10 transition-[translate,background-color]", checked ? "translate-x-4 bg-accent-fg" : "translate-x-0 bg-white")} />
    </span>
  </button>;
}

// `onClick` omitted entirely (not just disabled) renders this as a plain, non-interactive row -
// used for the quality row during offline playback, where there's nothing to actually switch to
// (see PlayerSettingsMenu's `qualityLocked`): shows what quality the file is without inviting a
// tap into a picker for it.
/** `wrap`: a value too wide for its row goes onto a second line instead of past the menu's edge. */
function MenuRow({ icon, label, value, onClick, wrap }: { icon: typeof Gauge; label: string; value: string; onClick?: () => void; wrap?: boolean }) {
  if (!onClick) {
    return <div className="flex w-full items-center justify-between gap-3 rounded-lg px-2.5 py-2 text-left text-sm mobile:py-3 mobile:text-[15px] text-zinc-500">
      <span className="flex items-center gap-2.5"><RowIcon icon={icon} />{label}</span>
      <span className="max-w-28 truncate text-xs mobile:max-w-44 mobile:text-sm">{value}</span>
    </div>;
  }
  return <button onClick={onClick} className="flex w-full items-center justify-between gap-3 rounded-lg px-2.5 py-2 text-left text-sm mobile:py-3 mobile:text-[15px] text-zinc-200 transition-colors hover:bg-white/6">
    <span className="flex items-center gap-2.5"><RowIcon icon={icon} />{label}</span>
    <span className={cn("flex items-center gap-1 text-zinc-200", wrap && "min-w-0")}>
      <span className={cn("max-w-28 text-xs mobile:max-w-44 mobile:text-sm", wrap ? "text-right" : "truncate")}>{value}</span>
      <ChevronRight className="h-4 w-4 shrink-0 text-zinc-500" strokeWidth={2.5} />
    </span>
  </button>;
}

/** The qualities, each with about how much the episode weighs in it, where its stream tells. */
function QualityPage({ linkOf, ...page }: { linkOf: (quality: string) => PlayerLink | undefined } & Omit<Parameters<typeof ListPage>[0], "notes">) {
  const { t } = useTranslation();
  const sizes = useQueries({ queries: page.options.map((quality) => streamSizeQuery(linkOf(quality))) });
  const mode = usePlayerPrefsStore((state) => state.dataSaver);
  const { wifiMaxHeight, mobileMaxHeight, setWifiMaxHeight, setMobileMaxHeight } = useNetworkPrefsStore();
  const limits = [
    { label: t(isMobile ? "settings.network.qualityWifi" : "settings.network.qualityMax"), value: wifiMaxHeight, set: setWifiMaxHeight },
    ...(isMobile ? [{ label: t("settings.network.qualityMobile"), value: mobileMaxHeight, set: setMobileMaxHeight }] : []),
  ];
  return <>
    <ListPage {...page} notes={sizes.map((size) => roughSize(size.data))} />
    {mode !== "off" && <div className="space-y-2 border-t border-white/10 p-2.5">
      {limits.map(({ label, value, set }) => <label key={label} className="flex items-center justify-between gap-2 text-xs text-zinc-300">
        {label}
        <select value={value} className="rounded-md bg-zinc-800 px-2 py-1 text-zinc-100" onChange={(event) => {
          const selected = QUALITY_LIMITS.find((height) => height === Number(event.currentTarget.value));
          if (selected !== undefined) set(selected);
        }}>
          {QUALITY_LIMITS.map((height) => <option key={height} value={height}>{height === 0 ? t("settings.network.qualityNoLimit") : `${height}p`}</option>)}
        </select>
      </label>)}
    </div>}
  </>;
}

function ListPage({ title, options, labels, notes, selected, onSelect, onBack }: { title: string; options: string[]; labels?: string[]; /** A remark beside each option, in their order. */ notes?: Array<string | null>; selected: string | undefined; onSelect: (value: string) => void; onBack: () => void }) {
  return <div className="w-56 p-1.5 mobile:w-full mobile:p-2">
    <button onClick={onBack} className="mb-1 flex w-full items-center gap-1 rounded-lg px-1.5 py-2 text-left text-sm mobile:py-3 mobile:text-[15px] font-semibold text-white transition-colors hover:bg-white/6">
      <ChevronLeft className="h-4 w-4 shrink-0" strokeWidth={2.5} />
      {title}
    </button>
    <div className="max-h-64 overflow-y-auto mobile:max-h-none">
      {options.map((option, index) => (
        <button
          key={option}
          onClick={() => onSelect(option)}
          className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-sm mobile:py-3 mobile:text-[15px] text-zinc-200 transition-colors hover:bg-white/6"
        >
          <span className="truncate">{labels?.[index] ?? option}</span>
          <span className="flex shrink-0 items-center gap-2">
            {notes?.[index] && <span className="text-xs tabular-nums text-zinc-500">{notes[index]}</span>}
            {selected === option && <Check className="h-4 w-4 shrink-0 text-accent-text" strokeWidth={2.5} />}
          </span>
        </button>
      ))}
    </div>
  </div>;
}

// Its own page rather than a plain ListPage: unlike every other picker here, this one needs an
// "off" entry that isn't just one of the options, plus a trailing action row (add a local file)
// that doesn't pick anything at all - two shapes ListPage's plain string-in/string-out contract
// has no room for.
function SubtitleListPage({
  title, offLabel, addLabel, styleLabel, delay, options, selectedId, onSelect, onAdd, onStyle, onBack,
}: {
  title: string;
  offLabel: string;
  addLabel: string;
  styleLabel: string;
  /** The row that opens the timing page - only while a track is on, there is nothing to move otherwise. */
  delay: { label: string; value: string; onOpen: () => void } | null;
  onStyle: () => void;
  options: { id: string; label: string }[];
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onAdd: () => void;
  onBack: () => void;
}) {
  return <div className="w-56 p-1.5 mobile:w-full mobile:p-2">
    <button onClick={onBack} className="mb-1 flex w-full items-center gap-1 rounded-lg px-1.5 py-2 text-left text-sm mobile:py-3 mobile:text-[15px] font-semibold text-white transition-colors hover:bg-white/6">
      <ChevronLeft className="h-4 w-4 shrink-0" strokeWidth={2.5} />
      {title}
    </button>
    <div className="max-h-64 overflow-y-auto mobile:max-h-none">
      <button onClick={() => onSelect(null)} className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-sm mobile:py-3 mobile:text-[15px] text-zinc-200 transition-colors hover:bg-white/6">
        <span className="truncate">{offLabel}</span>
        {selectedId === null && <Check className="h-4 w-4 shrink-0 text-accent-text" strokeWidth={2.5} />}
      </button>
      {options.map((option) => (
        <button
          key={option.id}
          onClick={() => onSelect(option.id)}
          className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-sm mobile:py-3 mobile:text-[15px] text-zinc-200 transition-colors hover:bg-white/6"
        >
          <span className="truncate">{option.label}</span>
          {selectedId === option.id && <Check className="h-4 w-4 shrink-0 text-accent-text" strokeWidth={2.5} />}
        </button>
      ))}
    </div>
    <div className="my-1 border-t border-white/8" />
    <button onClick={onAdd} className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm mobile:py-3 mobile:text-[15px] text-zinc-200 transition-colors hover:bg-white/6">
      <Plus className="h-4 w-4 shrink-0" strokeWidth={2.5} />
      <span className="truncate">{addLabel}</span>
    </button>
    {delay && (
      <button onClick={delay.onOpen} className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-sm mobile:py-3 mobile:text-[15px] text-zinc-200 transition-colors hover:bg-white/6">
        <span className="flex min-w-0 items-center gap-2"><Timer className="h-4 w-4 shrink-0" strokeWidth={2.5} /><span className="truncate">{delay.label}</span></span>
        <span className="flex shrink-0 items-center gap-1">
          <span className="text-xs tabular-nums text-zinc-400 mobile:text-sm">{delay.value}</span>
          <ChevronRight className="h-4 w-4 shrink-0 text-zinc-500" strokeWidth={2.5} />
        </span>
      </button>
    )}
    <button onClick={onStyle} className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-sm mobile:py-3 mobile:text-[15px] text-zinc-200 transition-colors hover:bg-white/6">
      <span className="flex min-w-0 items-center gap-2"><Type className="h-4 w-4 shrink-0" strokeWidth={2.5} /><span className="truncate">{styleLabel}</span></span>
      <ChevronRight className="h-4 w-4 shrink-0 text-zinc-500" strokeWidth={2.5} />
    </button>
  </div>;
}

// The selected track's timing: the current shift in large type, buttons to move it either way and
// what each direction means, since "+" alone doesn't say whether the lines come sooner or later.
function SubtitleDelayPage({ title, delayMs, onChange, onReset, onBack, t, locale }: {
  title: string;
  delayMs: number;
  onChange: (deltaMs: number) => void;
  onReset: () => void;
  onBack: () => void;
  t: TFunction;
  locale: string;
}) {
  const seconds = t("watch.subtitleDelay.secondsUnit");
  return <div className="w-72 p-1.5 mobile:w-full mobile:p-2">
    <button onClick={onBack} className="mb-1 flex w-full items-center gap-1 rounded-lg px-1.5 py-2 text-left text-sm mobile:py-3 mobile:text-[15px] font-semibold text-white transition-colors hover:bg-white/6">
      <ChevronLeft className="h-4 w-4 shrink-0" strokeWidth={2.5} />
      {title}
    </button>
    <p className="py-2 text-center text-2xl font-semibold tabular-nums text-white">{formatSubtitleDelay(delayMs, locale, seconds)}</p>
    <div className="grid grid-cols-4 gap-1.5 px-2.5">
      {SUBTITLE_DELAY_STEPS_MS.map((step) => (
        <button
          key={step}
          onClick={() => onChange(step)}
          className="flex h-9 items-center justify-center rounded-lg text-xs tabular-nums text-zinc-200 ring-1 ring-white/8 transition-colors hover:bg-white/6 mobile:h-11 mobile:text-sm"
        >
          {formatSubtitleDelay(step, locale, seconds)}
        </button>
      ))}
    </div>
    <div className="mt-2 flex justify-between px-2.5 text-[11px] text-zinc-500">
      <span>{t("watch.subtitleDelay.earlier")}</span>
      <span>{t("watch.subtitleDelay.later")}</span>
    </div>
    {!isMobile && <p className="mt-2 px-2.5 text-[11px] text-zinc-500">{t("watch.subtitleDelay.keys")}</p>}
    {delayMs !== 0 && (
      <>
        <div className="my-1 border-t border-white/8" />
        <button onClick={onReset} className="flex w-full items-center rounded-lg px-2.5 py-2 text-left text-sm text-zinc-300 transition-colors hover:bg-white/6 mobile:py-3 mobile:text-[15px]">
          {t("watch.subtitleDelay.reset")}
        </button>
      </>
    )}
  </div>;
}

/** A speed as the menu row shows it: no trailing zeros (1×, 1.5×, 1.05×). */
function speedLabel(speed: number): string {
  return `${Number(speed.toFixed(2))}×`;
}

// Its own page rather than a ListPage: any speed in the range, not one of a few. The slider and the
// -/+ buttons move in PLAYBACK_SPEED_STEP; the row below jumps straight to a common one.
function SpeedPage({ title, speed, normalLabel, onChange, onBack }: {
  title: string;
  speed: number;
  normalLabel: string;
  onChange: (speed: number) => void;
  onBack: () => void;
}) {
  const fill = ((speed - PLAYBACK_SPEED_MIN) / (PLAYBACK_SPEED_MAX - PLAYBACK_SPEED_MIN)) * 100;
  const stepButton = "flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/10 text-white transition-colors hover:bg-white/16 disabled:opacity-40 mobile:h-11 mobile:w-11";
  const value = <p className="text-2xl font-semibold tabular-nums text-white">{speed.toFixed(2)}×</p>;
  const minus = (
    <button onClick={() => onChange(speed - PLAYBACK_SPEED_STEP)} disabled={speed <= PLAYBACK_SPEED_MIN} aria-label="-" className={stepButton}>
      <Minus className="h-4 w-4" strokeWidth={2.5} />
    </button>
  );
  const plus = (
    <button onClick={() => onChange(speed + PLAYBACK_SPEED_STEP)} disabled={speed >= PLAYBACK_SPEED_MAX} aria-label="+" className={stepButton}>
      <Plus className="h-4 w-4" strokeWidth={2.5} />
    </button>
  );
  const slider = (
    <input
      type="range"
      min={PLAYBACK_SPEED_MIN}
      max={PLAYBACK_SPEED_MAX}
      step={PLAYBACK_SPEED_STEP}
      value={speed}
      onChange={(event) => onChange(Number(event.target.value))}
      style={{ "--fill": `${fill}%` } as React.CSSProperties}
      className="range-slider min-w-0 flex-1"
    />
  );
  return <div className="w-80 p-1.5 mobile:w-full mobile:p-2">
    <button onClick={onBack} className="mb-1 flex w-full items-center gap-1 rounded-lg px-1.5 py-2 text-left text-sm mobile:py-3 mobile:text-[15px] font-semibold text-white transition-colors hover:bg-white/6">
      <ChevronLeft className="h-4 w-4 shrink-0" strokeWidth={2.5} />
      {title}
    </button>
    {/* A phone's menu can be a narrow side panel: -/+ go beside the value there, so the slider gets
        a row of its own instead of whatever is left between two buttons. */}
    {isMobile ? <>
      <div className="flex items-center justify-between gap-2 px-2.5 py-1">{minus}{value}{plus}</div>
      <div className="flex px-2.5">{slider}</div>
    </> : <>
      <div className="flex justify-center py-2">{value}</div>
      <div className="flex items-center gap-2 px-2.5">{minus}{slider}{plus}</div>
    </>}
    <div className="mt-3 grid grid-cols-5 gap-1.5 px-2.5 pb-1">
      {PLAYBACK_SPEED_PRESETS.map((preset) => (
        <div key={preset} className="flex flex-col items-center gap-1">
          <button
            onClick={() => onChange(preset)}
            className={cn(
              "flex h-9 w-full items-center justify-center rounded-full text-xs font-semibold tabular-nums transition-colors mobile:h-11 mobile:text-sm",
              Math.abs(speed - preset) < 0.001 ? "bg-white text-black" : "bg-white/10 text-zinc-200 hover:bg-white/16",
            )}
          >
            {Number.isInteger(preset) ? preset.toFixed(1) : String(preset)}
          </button>
          {preset === 1 && <span className="text-[11px] text-zinc-500">{normalLabel}</span>}
        </div>
      ))}
    </div>
  </div>;
}

/** One labelled row of choices on the subtitle style page. */
function StyleChoices<T extends string | number>({ label, options, selected, onSelect, render, columns }: {
  label: string;
  /** Choices per row, so a row that wraps still lines up. */
  columns: number;
  options: readonly T[];
  selected: T;
  onSelect: (value: T) => void;
  render: (value: T) => React.ReactNode;
}) {
  return <div className="px-2.5 py-1.5">
    <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">{label}</p>
    <div className="grid gap-1.5" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
      {options.map((option) => (
        <button
          key={option}
          onClick={() => onSelect(option)}
          aria-pressed={selected === option}
          className={cn(
            "flex h-8 min-w-0 items-center justify-center truncate rounded-lg px-1.5 text-xs text-zinc-200 ring-1 transition-colors mobile:h-10 mobile:text-sm",
            selected === option ? "bg-white/12 ring-accent-text" : "ring-white/8 hover:bg-white/6",
          )}
        >
          {render(option)}
        </button>
      ))}
    </div>
  </div>;
}

// Changes apply at once - the subtitles on the video behind the menu show them too, and a sample
// at the top shows them when no line happens to be on screen.
function SubtitleStylePage({ title, onBack, t }: { title: string; onBack: () => void; t: TFunction }) {
  const style = usePlayerPrefsStore((s) => s.subtitleStyle);
  const setStyle = usePlayerPrefsStore((s) => s.setSubtitleStyle);
  const isDefault = (Object.keys(DEFAULT_SUBTITLE_STYLE) as (keyof SubtitleStyle)[]).every((key) => style[key] === DEFAULT_SUBTITLE_STYLE[key]);
  const boxStyle = subtitleBoxStyle(style);
  return <div className="w-80 p-1.5 mobile:w-full mobile:p-2">
    <button onClick={onBack} className="mb-1 flex w-full items-center gap-1 rounded-lg px-1.5 py-2 text-left text-sm mobile:py-3 mobile:text-[15px] font-semibold text-white transition-colors hover:bg-white/6">
      <ChevronLeft className="h-4 w-4 shrink-0" strokeWidth={2.5} />
      {title}
    </button>
    <div className="mx-2.5 mb-1.5 flex h-20 items-center justify-center overflow-hidden rounded-lg bg-linear-to-br from-zinc-500 via-zinc-700 to-zinc-900 px-2">
      {/* Capped so the largest size still fits the sample's box; the real overlay has no cap. */}
      <span className="max-w-full truncate rounded-md px-3 py-1 font-medium leading-snug" style={{ ...boxStyle, fontSize: `min(${boxStyle.fontSize}, 1.6rem)` }}>
        {t("watch.subtitleStyle.sample")}
      </span>
    </div>
    <StyleChoices label={t("watch.subtitleStyle.size")} options={SUBTITLE_SIZES} columns={5} selected={style.size} onSelect={(size) => setStyle({ size })} render={(size) => `${size}%`} />
    <StyleChoices
      label={t("watch.subtitleStyle.font")}
      options={SUBTITLE_FONTS}
      columns={3}
      selected={style.font}
      onSelect={(font) => setStyle({ font })}
      render={(font) => <span style={{ fontFamily: subtitleBoxStyle({ ...style, font }).fontFamily }}>{t(`watch.subtitleStyle.fonts.${font}`)}</span>}
    />
    <StyleChoices
      label={t("watch.subtitleStyle.color")}
      options={SUBTITLE_COLORS}
      columns={5}
      selected={style.color}
      onSelect={(color) => setStyle({ color })}
      render={(color) => <span aria-label={t(`watch.subtitleStyle.colors.${color}`)} title={t(`watch.subtitleStyle.colors.${color}`)} className="h-4 w-4 rounded-full ring-1 ring-black/40" style={{ background: SUBTITLE_COLOR_VALUES[color] }} />}
    />
    <StyleChoices label={t("watch.subtitleStyle.background")} options={SUBTITLE_BACKGROUNDS} columns={2} selected={style.background} onSelect={(background) => setStyle({ background })} render={(background) => t(`watch.subtitleStyle.backgrounds.${background}`)} />
    {!isDefault && (
      <>
        <div className="my-1 border-t border-white/8" />
        <button onClick={() => setStyle(DEFAULT_SUBTITLE_STYLE)} className="flex w-full items-center rounded-lg px-2.5 py-2 text-left text-sm text-zinc-300 transition-colors hover:bg-white/6 mobile:py-3 mobile:text-[15px]">
          {t("watch.subtitleStyle.reset")}
        </button>
      </>
    )}
  </div>;
}

// A YouTube-style drill-down menu (main list -> tap "Speed" -> its own page with a back arrow)
// rather than dumping every control flat in one panel - the flat version read as a wall of options
// with no hierarchy even at just three settings, and this scales worse the more get added (as
// Player/Quality below just did). "Player"/"Quality" only appear at all once there's more than one
// value to actually choose between - most episodes only ever resolve to a single stream.
export function PlayerSettingsMenu({
  playbackSpeed, onSelectSpeed,
  autoSkipSegments, onToggleAutoSkip,
  autoPlayNextEpisode, onToggleAutoPlay,
  dubOptions, selectedDubId, onSelectDub, onOpenDub, dubLoading, startPage = "main",
  translationOptions, selectedTranslation, onSelectTranslation,
  playerOptions, selectedPlayerName, onSelectPlayerName,
  qualityOptions, selectedQuality, onSelectQuality, qualityLocked, linkOfQuality,
  audioTrackOptions, selectedAudioTrack, onSelectAudioTrack,
  subtitleOptions, selectedSubtitleId, onSelectSubtitle, onAddSubtitleFile,
  subtitleDelayMs, onChangeSubtitleDelay, onResetSubtitleDelay,
  t,
}: {
  playbackSpeed: number;
  onSelectSpeed: (speed: PlaybackSpeed) => void;
  autoSkipSegments: boolean;
  onToggleAutoSkip: () => void;
  autoPlayNextEpisode: boolean;
  onToggleAutoPlay: () => void;
  dubOptions: { id: string; title: string }[];
  selectedDubId: string | undefined;
  onSelectDub: (groupId: string) => void;
  onOpenDub: () => void;
  /** Where it opens: the main list, or straight at the dubs (the phone's dub button under the seek bar). */
  startPage?: "main" | "dub";
  dubLoading: boolean;
  translationOptions: string[];
  selectedTranslation: string | undefined;
  onSelectTranslation: (name: string) => void;
  playerOptions: string[];
  selectedPlayerName: string | undefined;
  onSelectPlayerName: (name: string) => void;
  qualityOptions: string[];
  selectedQuality: string | undefined;
  onSelectQuality: (quality: string) => void;
  // Playing a downloaded copy - see VideoPlayerProps.offlinePlayback. Shows the quality row as a
  // plain (non-clickable) label reading whatever quality it was downloaded in, instead of the
  // usual "> tap to pick from other resolutions" row, since there's nothing else to switch to.
  qualityLocked: boolean;
  /** The stream behind a quality of the list. */
  linkOfQuality: (quality: string) => PlayerLink | undefined;
  // Streams of this dub that differ only in sound (Alloha serves some episodes so).
  audioTrackOptions: string[];
  selectedAudioTrack: string | undefined;
  onSelectAudioTrack: (audioTrack: string) => void;
  subtitleOptions: { id: string; label: string }[];
  selectedSubtitleId: string | null;
  onSelectSubtitle: (id: string | null) => void;
  onAddSubtitleFile: () => void;
  /** The selected track's shift; null with subtitles off. */
  subtitleDelayMs: number | null;
  onChangeSubtitleDelay: (deltaMs: number) => void;
  onResetSubtitleDelay: () => void;
  t: TFunction;
}) {
  const [page, setPage] = useState<"main" | "speed" | "dub" | "translation" | "player" | "quality" | "audio" | "subtitles" | "orientation" | "upscale" | "sleep" | "subtitleStyle" | "subtitleDelay">(startPage);
  const { i18n } = useTranslation();
  const sleepChoice = useSleepTimerStore((s) => s.choice);
  const sleepEndsAt = useSleepTimerStore((s) => s.endsAt);
  const setSleepTimer = useSleepTimerStore((s) => s.set);
  const sleepLabel = (choice: SleepTimerChoice) =>
    choice === "off" ? t("watch.settings.sleepOff")
      : choice === "episode" ? t("watch.settings.sleepEpisode")
        : choice === 60 ? t("watch.settings.sleepHour")
          : t("watch.settings.sleepMinutes", { count: choice });
  const stableVolume = usePlayerPrefsStore((s) => s.stableVolume);
  const setStableVolume = usePlayerPrefsStore((s) => s.setStableVolume);
  const selectedDub = dubOptions.find((d) => d.id === selectedDubId);
  // The phone's screen while watching - chosen here, where it is felt, and applied at once (the root
  // layout locks the screen from this same preference while the player is open).
  const playerOrientation = usePlayerPrefsStore((s) => s.playerOrientation);
  const setPlayerOrientation = usePlayerPrefsStore((s) => s.setPlayerOrientation);
  const orientationLabels: Record<PlayerOrientation, string> = {
    landscape: t("watch.settings.orientationLandscape"),
    any: t("watch.settings.orientationAny"),
  };
  // Anime4K (upscaler.ts) - offered only where WebGPU exists.
  const upscale = usePlayerPrefsStore((s) => s.upscale);
  const setUpscale = usePlayerPrefsStore((s) => s.setUpscale);
  const upscaleLabels: Record<UpscaleMode, string> = {
    off: t("watch.settings.upscaleOff"),
    light: t("watch.settings.upscaleLight"),
    strong: t("watch.settings.upscaleStrong"),
  };

  if (page === "upscale") {
    return <ListPage
      title={t("watch.settings.upscale")}
      options={Object.values(upscaleLabels)}
      selected={upscaleLabels[upscale]}
      onSelect={(label) => {
        const picked = (Object.keys(upscaleLabels) as UpscaleMode[]).find((key) => upscaleLabels[key] === label);
        if (picked) setUpscale(picked);
        setPage("main");
      }}
      onBack={() => setPage("main")}
    />;
  }

  if (page === "sleep") {
    return <ListPage
      title={t("watch.settings.sleepTimer")}
      options={SLEEP_TIMER_CHOICES.map(sleepLabel)}
      selected={sleepLabel(sleepChoice)}
      onSelect={(label) => {
        const picked = SLEEP_TIMER_CHOICES.find((choice) => sleepLabel(choice) === label);
        if (picked !== undefined) setSleepTimer(picked);
        setPage("main");
      }}
      onBack={() => setPage("main")}
    />;
  }

  if (page === "speed") {
    return <SpeedPage
      title={t("watch.settings.speed")}
      speed={playbackSpeed}
      normalLabel={t("watch.settings.speedNormal")}
      onChange={onSelectSpeed}
      onBack={() => setPage("main")}
    />;
  }
  if (page === "dub") {
    if (dubLoading) return <div className="w-56 p-1.5 mobile:w-full mobile:p-2"><div className="mb-1 flex items-center gap-1 px-1.5 py-2 text-sm font-semibold text-white">{t("watch.settings.dub")}</div><div className="space-y-1.5 p-1">{Array.from({ length: 5 }, (_, index) => <div key={index} className="h-8 animate-shimmer rounded-lg" />)}</div></div>;
    const labels = dubOptions.map((dub) => {
      const namesakes = dubOptions.filter(({ title }) => title === dub.title);
      return namesakes.length === 1 ? dub.title : `${dub.title} (${namesakes.indexOf(dub) + 1})`;
    });
    return <ListPage
      title={t("watch.settings.dub")}
      options={dubOptions.map((d) => d.id)}
      labels={labels}
      selected={selectedDubId}
      onSelect={(id) => { onSelectDub(id); setPage("main"); }}
      onBack={() => setPage("main")}
    />;
  }
  if (page === "translation") {
    return <ListPage title={t("watch.settings.translation")} options={translationOptions} selected={selectedTranslation} onSelect={(v) => { onSelectTranslation(v); setPage("main"); }} onBack={() => setPage("main")} />;
  }
  if (page === "player") {
    return <ListPage title={t(qualityLocked ? "watch.settings.watchOnline" : "watch.settings.player")} options={playerOptions} selected={selectedPlayerName} onSelect={(v) => { onSelectPlayerName(v); setPage("main"); }} onBack={() => setPage("main")} />;
  }
  if (page === "quality") {
    return <QualityPage linkOf={linkOfQuality} title={t("watch.settings.qualityForEpisode")} options={qualityOptions} selected={selectedQuality} onSelect={(v) => { onSelectQuality(v); setPage("main"); }} onBack={() => setPage("main")} />;
  }
  if (page === "audio") {
    return <ListPage title={t("watch.settings.audioTrack")} options={audioTrackOptions} selected={selectedAudioTrack} onSelect={(v) => { onSelectAudioTrack(v); setPage("main"); }} onBack={() => setPage("main")} />;
  }
  if (page === "orientation") {
    return <ListPage
      title={t("watch.settings.orientation")}
      options={Object.values(orientationLabels)}
      selected={orientationLabels[playerOrientation]}
      onSelect={(label) => {
        const picked = (Object.keys(orientationLabels) as PlayerOrientation[]).find((key) => orientationLabels[key] === label);
        if (picked) setPlayerOrientation(picked);
        setPage("main");
      }}
      onBack={() => setPage("main")}
    />;
  }
  if (page === "subtitleStyle") {
    return <SubtitleStylePage title={t("watch.subtitleStyle.title")} onBack={() => setPage("subtitles")} t={t} />;
  }
  if (page === "subtitleDelay" && subtitleDelayMs !== null) {
    return <SubtitleDelayPage
      title={t("watch.subtitleDelay.title")}
      delayMs={subtitleDelayMs}
      onChange={onChangeSubtitleDelay}
      onReset={onResetSubtitleDelay}
      onBack={() => setPage("subtitles")}
      t={t}
      locale={i18n.language}
    />;
  }
  if (page === "subtitles" || page === "subtitleDelay") {
    return <SubtitleListPage
      title={t("watch.settings.subtitles")}
      offLabel={t("watch.subtitles.off")}
      addLabel={t("watch.subtitles.addFile")}
      styleLabel={t("watch.subtitleStyle.title")}
      delay={subtitleDelayMs === null ? null : {
        label: t("watch.subtitleDelay.title"),
        value: formatSubtitleDelay(subtitleDelayMs, i18n.language, t("watch.subtitleDelay.secondsUnit")),
        onOpen: () => setPage("subtitleDelay"),
      }}
      onStyle={() => setPage("subtitleStyle")}
      options={subtitleOptions}
      selectedId={selectedSubtitleId}
      onSelect={(id) => { onSelectSubtitle(id); setPage("main"); }}
      onAdd={() => { onAddSubtitleFile(); setPage("main"); }}
      onBack={() => setPage("main")}
    />;
  }

  // A source with no real per-dub grouping names its one-and-only group "Episodes" - a structural
  // placeholder, not an actual dub name (see isGenericDubTitle) - so with nothing else to pick from
  // either, this row would only ever announce that placeholder as if it meant something.
  const hideDubRow = dubOptions.length <= 1 && isGenericDubTitle(dubOptions[0]?.title);

  return <div className="w-56 p-1.5 mobile:w-full mobile:p-2">
    {!hideDubRow && <MenuRow icon={Mic} label={t("watch.settings.dub")} value={selectedDub?.title ?? "—"} onClick={() => { onOpenDub(); setPage("dub"); }} />}
    {translationOptions.length > 1 && <MenuRow icon={Languages} label={t("watch.settings.translation")} value={selectedTranslation ?? "—"} onClick={() => setPage("translation")} />}
    {playerOptions.length > 0 && <MenuRow icon={MonitorPlay}
      label={t(qualityLocked ? "watch.settings.watchOnline" : "watch.settings.player")}
      value={qualityLocked ? t("watch.settings.downloadedCopy") : selectedPlayerName ?? "—"}
      wrap={qualityLocked}
      {...(qualityLocked || playerOptions.length > 1 ? { onClick: () => setPage("player") } : {})} />}
    {qualityLocked
      ? selectedQuality && <MenuRow icon={SlidersHorizontal} label={t("watch.settings.quality")} value={selectedQuality} />
      : qualityOptions.length > 1 && <MenuRow icon={SlidersHorizontal} label={t("watch.settings.quality")} value={selectedQuality ?? "—"} onClick={() => setPage("quality")} />}
    {audioTrackOptions.length > 1 && <MenuRow icon={AudioLines} label={t("watch.settings.audioTrack")} value={selectedAudioTrack ?? "—"} onClick={() => setPage("audio")} />}
    <MenuRow icon={Gauge} label={t("watch.settings.speed")} value={speedLabel(playbackSpeed)} onClick={() => setPage("speed")} />
    <MenuRow
      icon={Moon}
      label={t("watch.settings.sleepTimer")}
      value={sleepEndsAt !== null ? t("watch.settings.sleepLeft", { count: minutesLeft(sleepEndsAt, Date.now()) }) : sleepLabel(sleepChoice)}
      onClick={() => setPage("sleep")}
    />
    <MenuRow
      icon={Captions}
      label={t("watch.settings.subtitles")}
      value={subtitleOptions.find((o) => o.id === selectedSubtitleId)?.label ?? t("watch.subtitles.off")}
      onClick={() => setPage("subtitles")}
    />
    {isMobile && <MenuRow icon={RotateCwSquare} label={t("watch.settings.orientation")} value={orientationLabels[playerOrientation]} onClick={() => setPage("orientation")} />}
    {isWebGpuAvailable() && <MenuRow icon={Sparkles} label={t("watch.settings.upscale")} value={upscaleLabels[upscale]} onClick={() => setPage("upscale")} />}
    <div className="my-1 border-t border-white/8" />
    <ToggleRow icon={FastForward} label={t("watch.settings.autoSkipSegments")} checked={autoSkipSegments} onChange={onToggleAutoSkip} />
    <ToggleRow icon={SkipForward} label={t("watch.settings.autoPlayNextEpisode")} checked={autoPlayNextEpisode} onChange={onToggleAutoPlay} />
    <ToggleRow icon={AudioWaveform} label={t("watch.settings.stableVolume")} checked={stableVolume} onChange={() => setStableVolume(!stableVolume)} />
  </div>;
}
