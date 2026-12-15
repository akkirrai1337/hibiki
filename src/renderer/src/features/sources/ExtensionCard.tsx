// One source in the Extensions tab: icon, name, language, capabilities and its install/update actions.
import { useMemo, useState } from "react";
import { isMobile } from "@/lib/mobile";
import { useTranslation } from "react-i18next";
import { AnimatePresence, motion } from "motion/react";
import { RefreshCw, Radio, Check, Trash2, Sparkles, Play, Layers, Shuffle, Activity, UserRound, MessageSquare, Star, Settings2 } from "lucide-react";
import { cn } from "@/lib/cn";
import { isExtensionVersionNewer } from "@/lib/version";
import { supportsHostApi } from "@shared/hostApi";
import { BottomSheet, SheetOption } from "@/components/BottomSheet";
import type { MarketplaceExtension, SourceCapability } from "@shared/types";

const CAPABILITY_ICONS: Record<SourceCapability, typeof Sparkles> = {
  LATEST_RELEASES: Sparkles,
  PLAYBACK: Play,
  RELATED_TITLES: Layers,
  SIMILAR_TITLES: Shuffle,
  ACCOUNT: UserRound,
  COMMENTS: MessageSquare,
  REVIEWS: Star,
  LIBRARY_SYNC: RefreshCw,
  ACTIVITY_SYNC: Activity,
};

/*
 * Which capabilities are worth a row's scarce horizontal space, most telling first.
 *
 * Playback is the one that decides whether a source is usable at all; an account and what it
 * unlocks is the next thing anyone looks for. The relationship graph capabilities are last: they
 * are nice, and nobody picks a source for them. Everything past the first few becomes a "+n", so
 * the language and version - which were being truncated to "RU…" by a row of eight icons - keep
 * their room.
 */
const CAPABILITY_PRIORITY: SourceCapability[] = [
  "PLAYBACK",
  "ACCOUNT",
  "LATEST_RELEASES",
  "LIBRARY_SYNC",
  "ACTIVITY_SYNC",
  "COMMENTS",
  "REVIEWS",
  "RELATED_TITLES",
  "SIMILAR_TITLES",
];

const MAX_VISIBLE_CAPABILITIES = 3;

const CAPABILITY_LABEL_KEYS: Record<SourceCapability, string> = {
  LATEST_RELEASES: "sources.capability.latest",
  PLAYBACK: "sources.capability.playback",
  RELATED_TITLES: "sources.capability.related",
  SIMILAR_TITLES: "sources.capability.similar",
  ACCOUNT: "sources.capability.account",
  COMMENTS: "sources.capability.comments",
  REVIEWS: "sources.capability.reviews",
  LIBRARY_SYNC: "sources.capability.librarySync",
  ACTIVITY_SYNC: "sources.capability.activitySync",
};

/** The short code shown next to a version: the tag in capitals, with Ukrainian as UA (the country people know it by). */
function languageBadge(lang: string): string {
  return lang.toLowerCase() === "uk" ? "UA" : lang.toUpperCase();
}

const MOBILE_CARD_STYLE: React.CSSProperties = { contentVisibility: "auto", containIntrinsicSize: "auto 104px" };

export function ExtensionCard({
  extension,
  installedVersion,
  updateAvailable,
  installing,
  errorMessage,
  selected,
  onInstall,
  onUninstall,
  onOpenSettings,
  hasSettings,
  onSelect,
}: {
  extension: MarketplaceExtension;
  installedVersion: string | null;
  updateAvailable?: boolean;
  installing: boolean;
  errorMessage?: string;
  selected: boolean;
  onInstall: () => void;
  onUninstall: () => void;
  onOpenSettings: () => void;
  hasSettings: boolean;
  onSelect: () => void;
}) {
  const { t } = useTranslation();
  // Decided by the parent, not recomputed here: an update can come from one of this source's
  // resolvers rather than the source itself (see isExtensionUpdateAvailable), in which case
  // `extension.version` and `installedVersion` are equal and comparing them here would have this
  // card read "up to date" while sitting under the "updates available" header.
  const upToDate = installedVersion !== null && !updateAvailable;
  // Published, but only for a newer app: installing it would be refused (core/extensions/runtime).
  const needsNewerApp = !supportsHostApi(extension);
  const blockedUpdate = installedVersion !== null && !updateAvailable && needsNewerApp && isExtensionVersionNewer(extension.version, installedVersion);
  // ...which is also why the arrow only shows when the two versions actually differ. A resolver
  // update would otherwise render as "1.0.2 → 1.0.2".
  const versionLabel = installedVersion && !upToDate && installedVersion !== extension.version
    ? `${installedVersion} → ${extension.version}`
    : installedVersion ?? extension.version;
  const [menuOpen, setMenuOpen] = useState(false);
  const clickable = installedVersion !== null && !installing;
  // Ordered by what a person actually chooses a source on, then cut - see CAPABILITY_PRIORITY.
  const orderedCapabilities = useMemo(
    () => [...extension.capabilities].sort((a, b) => CAPABILITY_PRIORITY.indexOf(a) - CAPABILITY_PRIORITY.indexOf(b)),
    [extension.capabilities],
  );
  const shownCapabilities = orderedCapabilities.slice(0, MAX_VISIBLE_CAPABILITIES);
  const hiddenCapabilities = orderedCapabilities.slice(MAX_VISIBLE_CAPABILITIES);

  return (
    <motion.div
      // The phone lists every source of every repository (hundreds of cards): no layout tracking, which
      // measured them all on each render, and the cards out of view are neither laid out nor painted
      // until scrolled to. Entering the page stalled on them.
      layout={!isMobile}
      initial={{ opacity: 0, scale: 0.96 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 0.96 }}
      transition={{ duration: 0.18, ease: "easeOut" }}
      style={isMobile ? MOBILE_CARD_STYLE : undefined}
      className={cn(
        "flex flex-col gap-1.5 rounded-xl border p-2.5 transition-colors",
        selected ? "border-accent/40 bg-accent/[.06]" : "border-border bg-text/[.03]",
      )}
    >
      <div className="flex items-center gap-2.5">
        <div onClick={clickable ? onSelect : undefined} className={cn("flex min-w-0 flex-1 items-center gap-2.5", clickable && "cursor-pointer")}>
          <div className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-full bg-text/[.06]">
            {extension.iconUrl ? <img src={extension.iconUrl} alt="" className="h-full w-full object-cover" /> : <Radio className="h-4 w-4 text-muted" strokeWidth={1.75} />}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1">
              <p className="select-text truncate text-[13px] font-bold text-text">{extension.name}</p>
              <AnimatePresence>
                {selected && (
                  <motion.span
                    layout
                    initial={{ opacity: 0, scale: 0.5 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.5 }}
                    transition={{ duration: 0.15, ease: "easeOut" }}
                    className="flex shrink-0 items-center justify-center"
                  >
                    <Check className="h-3.5 w-3.5 text-accent-text" strokeWidth={2.5} />
                  </motion.span>
                )}
              </AnimatePresence>
            </div>
            <div className="flex items-center gap-1.5">
              <p className={cn("truncate text-[11px] font-medium", installedVersion && !upToDate ? "text-accent-text" : "text-muted")}>
                {languageBadge(extension.lang)} · {versionLabel}
                {extension.isNsfw && <span className="ml-1 font-bold text-rose-400">· {t("sources.nsfwBadge")}</span>}
              </p>
              {/* An Aniyomi extension (Android): runs natively, installed as one package with its sibling sources. */}
              {extension.apkPackage && <span title={extension.apkPackage} className="shrink-0 rounded bg-text/[.08] px-1 py-px text-[9.5px] font-bold tracking-wide text-muted">APK</span>}
              {extension.capabilities.length > 0 && (
                <div className="flex shrink-0 items-center gap-1">
                  {shownCapabilities.map((capability) => {
                    const CapabilityIcon = CAPABILITY_ICONS[capability];
                    return (
                      <span key={capability} title={t(CAPABILITY_LABEL_KEYS[capability])} className="flex items-center">
                        <CapabilityIcon className="h-3 w-3 text-muted" strokeWidth={2} />
                      </span>
                    );
                  })}
                  {hiddenCapabilities.length > 0 && (
                    // The rest are still readable, just on hover rather than as eight identical
                    // grey glyphs nobody can tell apart at 12px anyway.
                    <span
                      title={hiddenCapabilities.map((capability) => t(CAPABILITY_LABEL_KEYS[capability])).join(", ")}
                      className="text-[10px] font-bold text-muted"
                    >
                      +{hiddenCapabilities.length}
                    </span>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
        {installedVersion === null ? (
          <button
            onClick={onInstall}
            disabled={installing || needsNewerApp}
            title={needsNewerApp ? t("sources.needsNewerApp") : undefined}
            className="shrink-0 rounded-lg bg-text px-2.5 py-1.5 text-xs font-bold text-bg transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            {t("sources.install")}
          </button>
        ) : (
          <div className="relative shrink-0">
            <button
              onClick={() => setMenuOpen((v) => !v)}
              disabled={installing}
              className="rounded-lg border border-border px-2.5 py-1.5 text-xs font-bold text-text/80 transition-colors hover:bg-text/[.06] disabled:opacity-50"
            >
              {t("sources.manage")}
            </button>
            {/* Phone: a sheet. The dropdown below sits inside the card, whose content-visibility clips
                whatever leaves its box - the menu opened out of sight and the button seemed dead. */}
            {isMobile && (
              <BottomSheet open={menuOpen} onClose={() => setMenuOpen(false)} title={extension.name}>
                {!upToDate && <SheetOption icon={<RefreshCw className="h-5 w-5" strokeWidth={2} />} label={t("sources.update")} onClick={() => { setMenuOpen(false); onInstall(); }} />}
                {hasSettings && <SheetOption icon={<Settings2 className="h-5 w-5" strokeWidth={2} />} label={t("sources.settings")} onClick={() => { setMenuOpen(false); onOpenSettings(); }} />}
                <SheetOption danger icon={<Trash2 className="h-5 w-5" strokeWidth={2} />} label={t("sources.uninstall")} onClick={() => { setMenuOpen(false); onUninstall(); }} />
              </BottomSheet>
            )}
            <AnimatePresence>
              {menuOpen && !isMobile && (
                <>
                  <div className="fixed inset-0 z-40" onClick={() => setMenuOpen(false)} />
                  {/* No `scale` - see LibraryButton in anime.$sourceId.$animeId.tsx for why. */}
                  <motion.div
                    initial={{ opacity: 0, y: -4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={{ type: "spring", stiffness: 500, damping: 45 }}
                    className="absolute right-0 top-9 z-50 w-40 overflow-hidden rounded-xl border border-border bg-surface shadow-2xl"
                  >
                    {!upToDate && (
                      <button onClick={() => { setMenuOpen(false); onInstall(); }} className="block w-full px-3 py-2 text-left text-sm text-text hover:bg-text/[.06]">{t("sources.update")}</button>
                    )}
                    {hasSettings && (
                      <button onClick={() => { setMenuOpen(false); onOpenSettings(); }} className="block w-full px-3 py-2 text-left text-sm text-text hover:bg-text/[.06]">{t("sources.settings")}</button>
                    )}
                    <button onClick={() => { setMenuOpen(false); onUninstall(); }} className="block w-full px-3 py-2 text-left text-sm text-rose-400 hover:bg-text/[.06]">{t("sources.uninstall")}</button>
                  </motion.div>
                </>
              )}
            </AnimatePresence>
          </div>
        )}
      </div>
      {(blockedUpdate || (installedVersion === null && needsNewerApp)) && (
        <p className="pl-[46px] text-xs text-muted">
          {blockedUpdate ? t("sources.updateNeedsNewerApp", { version: extension.version }) : t("sources.needsNewerApp")}
        </p>
      )}
      {errorMessage && <p className="select-text pl-[46px] text-xs text-rose-400">{errorMessage}</p>}
    </motion.div>
  );
}
