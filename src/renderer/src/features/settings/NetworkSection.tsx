import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { FastForward, Gauge, HardDrive, BarChart3, Download, Globe, ShieldCheck, ShieldOff, Smartphone, Home, Timer, Wifi } from "lucide-react";
import { cn } from "@/lib/cn";
import { isMobile } from "@/lib/mobile";
import { usePlayerPrefsStore, type DataSaverMode } from "@/stores/playerPrefsStore";
import { useAutoQualityCap } from "@/lib/connectionQuality";
import { hibiki } from "@/lib/hibiki";
import { forgetAllPersisted, persistedSize } from "@/lib/persistedQuery";
import { BUFFER_SECONDS, useNetworkPrefsStore, type BufferMode, type HomeRefreshMode, type QualityLimit } from "@/stores/networkPrefsStore";
import { videoCache } from "@/lib/videoCache";
import { resetTrafficStats, useTrafficHistory } from "@/lib/trafficStats";
import { TrafficChart, formatBytes } from "@/components/TrafficChart";
import type { DohProvider } from "@shared/types";
import { isValidProxy, parseProxy } from "@shared/proxy";
import { SettingsSection, SettingsRow, SettingsGroup, SettingsToggleRow, ChoiceGroup, ChoiceRow } from "./primitives";

const DATA_SAVER_MODES: DataSaverMode[] = ["auto", "on", "off"];

const HOME_REFRESH_MODES: HomeRefreshMode[] = ["launch", "day", "3days", "manual"];
const BUFFER_MODES: BufferMode[] = ["low", "normal", "high"];
const QUALITY_LIMITS: QualityLimit[] = [0, 1080, 720, 480, 360];

/** What is kept to avoid downloading it again: home rows and filter lists saved by the app, plus
 * (desktop) the web view's own HTTP cache, where posters live. */
function CacheRow() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const size = useQuery({
    queryKey: ["cacheSize"],
    queryFn: async () =>
      persistedSize() +
      ((await hibiki.app.httpCacheSize?.()) ?? 0) +
      ((await hibiki.network.sourceCacheSize().catch(() => 0)) ?? 0) +
      (await videoCache.size()) +
      ((await hibiki.player.native?.cacheSize().catch(() => null))?.bytes ?? 0),
    staleTime: 0,
    gcTime: 0,
  });
  const clear = useMutation({
    mutationFn: async () => {
      forgetAllPersisted();
      await hibiki.app.clearHttpCache?.();
      await hibiki.network.clearSourceCache().catch(() => undefined);
      await videoCache.clear();
      await hibiki.player.native?.clearCache().catch(() => undefined);
    },
    onSuccess: () => {
      // The rows on screen came from what was just thrown away: drop them too, so Home loads afresh.
      for (const key of ["hero", "popular-pool", "latest", "filterCatalog", "catalog", "searchResults"]) queryClient.removeQueries({ queryKey: [key] });
      void size.refetch();
    },
  });
  return (
    <SettingsRow icon={<HardDrive className="h-[18px] w-[18px]" strokeWidth={2} />}>
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-text">{t("settings.network.cache")}</p>
          <p className="mt-0.5 text-xs leading-relaxed text-muted">
            {t(hibiki.app.clearHttpCache ? "settings.network.cacheHint" : "settings.network.cacheHintMobile")}
          </p>
          <p className="mt-1 text-xs text-muted">{size.data === undefined ? "…" : t("settings.network.cacheSize", { size: formatBytes(size.data) })}</p>
        </div>
        <button
          onClick={() => clear.mutate()}
          disabled={clear.isPending}
          className="shrink-0 rounded-lg bg-text/5 px-3 py-1.5 text-sm font-medium text-text transition-colors hover:bg-text/8 disabled:opacity-50"
        >
          {t("settings.network.cacheClear")}
        </button>
      </div>
    </SettingsRow>
  );
}

/** How much the downloaded episodes take on this device, which titles take it, and the way to them. */
function DownloadsStorageRow() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const episodes = useQuery({ queryKey: ["downloadedEpisodes"], queryFn: () => hibiki.downloads.list() });
  const list = episodes.data ?? [];
  const byTitle = new Map<string, number>();
  for (const ep of list) byTitle.set(`${ep.sourceId}:${ep.animeId}`, (byTitle.get(`${ep.sourceId}:${ep.animeId}`) ?? 0) + ep.fileSizeBytes);
  const shares = [...byTitle].sort((a, b) => b[1] - a[1]);
  const total = list.reduce((sum, ep) => sum + ep.fileSizeBytes, 0);
  return (
    <SettingsRow icon={<Download className="h-[18px] w-[18px]" strokeWidth={2} />}>
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-text">{t("downloads.title")}</p>
          <p className="mt-0.5 text-xs text-muted">
            {episodes.data === undefined
              ? "…"
              : list.length === 0
                ? t("downloads.empty")
                : `${formatBytes(total)} · ${t("downloads.episodes", { count: list.length })} · ${t("downloads.titles", { count: byTitle.size })}`}
          </p>
        </div>
        <button
          onClick={() => void navigate({ to: "/downloads" })}
          className="shrink-0 rounded-lg bg-text/5 px-3 py-1.5 text-sm font-medium text-text transition-colors hover:bg-text/8"
        >
          {t("settings.network.downloadsOpen")}
        </button>
      </div>
      {/* Each title's share, the biggest first. */}
      {shares.length > 0 && (
        <div className="mt-3 flex h-1.5 gap-0.5 overflow-hidden rounded-full">
          {shares.map(([key, bytes], index) => (
            <span key={key} className="h-full rounded-full bg-accent" style={{ flexGrow: Math.max(bytes, 1), flexBasis: 0, opacity: Math.max(0.25, 1 - index * 0.2) }} />
          ))}
        </div>
      )}
    </SettingsRow>
  );
}

const MAX_DOWNLOAD_OPTIONS = [1, 2, 3, 4];
const TIMEOUT_OPTIONS = [15, 25, 45];
const DOH_OPTIONS: DohProvider[] = ["off", "cloudflare", "google", "adguard"];

function TrafficRow() {
  const { t } = useTranslation();
  const history = useTrafficHistory();
  const [range, setRange] = useState<7 | 30>(30);
  return (
    <SettingsRow icon={<BarChart3 className="h-[18px] w-[18px]" strokeWidth={2} />}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-text">{t("settings.network.trafficTitle")}</p>
          <p className="mt-0.5 text-xs leading-relaxed text-muted">{t("settings.network.trafficHint")}</p>
        </div>
        <button
          onClick={resetTrafficStats}
          className="shrink-0 rounded-lg bg-text/5 px-3 py-1.5 text-sm font-medium text-text transition-colors hover:bg-text/8"
        >
          {t("settings.network.trafficReset")}
        </button>
      </div>
      <div className="mt-4">
        <TrafficChart history={history} range={range} onRangeChange={setRange} />
      </div>
    </SettingsRow>
  );
}

function CloudflareResetRow() {
  const { t } = useTranslation();
  const reset = useMutation({ mutationFn: () => hibiki.network.resetCloudflare() });
  return (
    <SettingsRow icon={<ShieldOff className="h-[18px] w-[18px]" strokeWidth={2} />}>
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-text">{t("settings.network.cloudflareReset")}</p>
          <p className="mt-0.5 text-xs leading-relaxed text-muted">{t(reset.isSuccess ? "settings.network.cloudflareResetDone" : "settings.network.cloudflareResetHint")}</p>
        </div>
        <button
          onClick={() => reset.mutate()}
          disabled={reset.isPending}
          className="shrink-0 rounded-lg bg-text/5 px-3 py-1.5 text-sm font-medium text-text transition-colors hover:bg-text/8 disabled:opacity-50"
        >
          {t("settings.network.cloudflareResetButton")}
        </button>
      </div>
    </SettingsRow>
  );
}

/** A proxy for all the app's traffic, applied when the field is left. */
function ProxyRow() {
  const { t } = useTranslation();
  const proxy = useNetworkPrefsStore((s) => s.proxy);
  const setProxy = useNetworkPrefsStore((s) => s.setProxy);
  const [draft, setDraft] = useState(proxy);
  useEffect(() => setDraft(proxy), [proxy]);
  const valid = isValidProxy(draft);
  const applied = parseProxy(proxy);
  const socksLogin = applied?.scheme === "socks5" && applied.username !== "";
  const commit = () => { if (valid) setProxy(draft); };
  return (
    <SettingsRow icon={<Globe className="h-[18px] w-[18px]" strokeWidth={2} />}>
      <p className="text-sm font-semibold text-text">{t("settings.network.proxy")}</p>
      <p className="mt-0.5 text-xs leading-relaxed text-muted">{t("settings.network.proxyHint")}</p>
      <input
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => { if (event.key === "Enter") commit(); }}
        placeholder="http://127.0.0.1:8080"
        spellCheck={false}
        className={cn(
          "mt-3 w-full rounded-lg border bg-text/3 px-3 py-2 text-sm text-text outline-hidden placeholder:text-muted/60 focus:border-accent",
          valid ? "border-text/10" : "border-red-500/60",
        )}
      />
      {!valid && <p className="mt-1.5 text-xs text-red-400">{t("settings.network.proxyInvalid")}</p>}
      {/* The phone's web view has no SOCKS5 login (Chromium lacks it): its own requests go direct. */}
      {isMobile && socksLogin && <p className="mt-1.5 text-xs leading-relaxed text-amber-600 dark:text-amber-300">{t("settings.network.proxySocksLogin")}</p>}
    </SettingsRow>
  );
}

export function NetworkSection() {
  const { t } = useTranslation();
  const homeRefresh = useNetworkPrefsStore((s) => s.homeRefresh);
  const setHomeRefresh = useNetworkPrefsStore((s) => s.setHomeRefresh);
  const bufferMode = useNetworkPrefsStore((s) => s.bufferMode);
  const setBufferMode = useNetworkPrefsStore((s) => s.setBufferMode);
  const wifiOnlyDownloads = useNetworkPrefsStore((s) => s.wifiOnlyDownloads);
  const setWifiOnlyDownloads = useNetworkPrefsStore((s) => s.setWifiOnlyDownloads);
  const wifiOnlyAutoplay = useNetworkPrefsStore((s) => s.wifiOnlyAutoplay);
  const setWifiOnlyAutoplay = useNetworkPrefsStore((s) => s.setWifiOnlyAutoplay);
  const maxDownloads = useNetworkPrefsStore((s) => s.maxDownloads);
  const setMaxDownloads = useNetworkPrefsStore((s) => s.setMaxDownloads);
  const requestTimeoutSeconds = useNetworkPrefsStore((s) => s.requestTimeoutSeconds);
  const setRequestTimeoutSeconds = useNetworkPrefsStore((s) => s.setRequestTimeoutSeconds);
  const doh = useNetworkPrefsStore((s) => s.doh);
  const setDoh = useNetworkPrefsStore((s) => s.setDoh);
  return (
    <SettingsSection>
      <ChoiceGroup>
        <DataSaverRow />
        <QualityLimitRows />
        <ChoiceRow
          icon={<FastForward className="h-[18px] w-[18px]" strokeWidth={2} />}
          title={t("settings.network.buffer")}
          hint={t("settings.network.bufferHint")}
          value={bufferMode}
          onChange={setBufferMode}
          options={BUFFER_MODES.map((id) => ({ id, label: t(`settings.network.bufferModes.${id}`, { seconds: BUFFER_SECONDS[id] }) }))}
        />
        <ChoiceRow
          icon={<Home className="h-[18px] w-[18px]" strokeWidth={2} />}
          title={t("settings.network.homeRefresh")}
          hint={t("settings.network.homeRefreshHint")}
          value={homeRefresh}
          onChange={setHomeRefresh}
          options={HOME_REFRESH_MODES.map((id) => ({ id, label: t(`settings.network.homeRefreshModes.${id}`) }))}
        />
        <ChoiceRow
          icon={<Download className="h-[18px] w-[18px]" strokeWidth={2} />}
          title={t("settings.network.maxDownloads")}
          hint={t("settings.network.maxDownloadsHint")}
          value={String(maxDownloads)}
          onChange={(id) => setMaxDownloads(Number(id))}
          options={MAX_DOWNLOAD_OPTIONS.map((count) => ({ id: String(count), label: String(count) }))}
        />
        <ChoiceRow
          icon={<Timer className="h-[18px] w-[18px]" strokeWidth={2} />}
          title={t("settings.network.timeout")}
          hint={t("settings.network.timeoutHint")}
          value={String(requestTimeoutSeconds)}
          onChange={(id) => setRequestTimeoutSeconds(Number(id))}
          options={TIMEOUT_OPTIONS.map((seconds) => ({ id: String(seconds), label: t("settings.network.seconds", { seconds }) }))}
        />
        {/* The WebView offers no way to set it; the desktop applies it to Chromium and Node. */}
        {!isMobile && (
          <ChoiceRow
            icon={<ShieldCheck className="h-[18px] w-[18px]" strokeWidth={2} />}
            title={t("settings.network.doh")}
            hint={t("settings.network.dohHint")}
            value={doh}
            onChange={setDoh}
            options={DOH_OPTIONS.map((id) => ({ id, label: t(`settings.network.dohProviders.${id}`) }))}
          />
        )}
      </ChoiceGroup>
      {/* Only the phone can tell mobile data from Wi-Fi. */}
      {isMobile && (
        <SettingsGroup>
          <SettingsToggleRow
            icon={<Smartphone className="h-[18px] w-[18px]" strokeWidth={2} />}
            title={t("settings.network.wifiOnlyDownloads")}
            hint={t("settings.network.wifiOnlyDownloadsHint")}
            checked={wifiOnlyDownloads}
            onChange={setWifiOnlyDownloads}
          />
          <SettingsToggleRow
            icon={<Smartphone className="h-[18px] w-[18px]" strokeWidth={2} />}
            title={t("settings.network.wifiOnlyAutoplay")}
            hint={t("settings.network.wifiOnlyAutoplayHint")}
            checked={wifiOnlyAutoplay}
            onChange={setWifiOnlyAutoplay}
          />
        </SettingsGroup>
      )}
      <ProxyRow />
      <CloudflareResetRow />
      <TrafficRow />
      <CacheRow />
      <DownloadsStorageRow />
    </SettingsSection>
  );
}

/** The tallest quality picked by itself, per kind of network. Nothing to limit with data saver off:
 * then the source's own pick plays. */
function QualityLimitRows() {
  const { t } = useTranslation();
  const mode = usePlayerPrefsStore((s) => s.dataSaver);
  const wifi = useNetworkPrefsStore((s) => s.wifiMaxHeight);
  const setWifi = useNetworkPrefsStore((s) => s.setWifiMaxHeight);
  const mobile = useNetworkPrefsStore((s) => s.mobileMaxHeight);
  const setMobile = useNetworkPrefsStore((s) => s.setMobileMaxHeight);
  if (mode === "off") return null;
  const options = QUALITY_LIMITS.map((height) => ({ id: String(height), label: height === 0 ? t("settings.network.qualityNoLimit") : `${height}p` }));
  return (
    <>
      <ChoiceRow
        icon={<Wifi className="h-[18px] w-[18px]" strokeWidth={2} />}
        title={t(isMobile ? "settings.network.qualityWifi" : "settings.network.qualityMax")}
        hint={t("settings.network.qualityHint")}
        value={String(wifi)}
        onChange={(id) => setWifi(Number(id) as QualityLimit)}
        options={options}
      />
      {isMobile && (
        <ChoiceRow
          icon={<Smartphone className="h-[18px] w-[18px]" strokeWidth={2} />}
          title={t("settings.network.qualityMobile")}
          hint={t("settings.network.qualityHint")}
          value={String(mobile)}
          onChange={(id) => setMobile(Number(id) as QualityLimit)}
          options={options}
        />
      )}
    </>
  );
}

/** Data saver's three modes, and in "auto" what it is deciding right now. */
function DataSaverRow() {
  const { t } = useTranslation();
  const mode = usePlayerPrefsStore((s) => s.dataSaver);
  const setMode = usePlayerPrefsStore((s) => s.setDataSaver);
  const cap = useAutoQualityCap();
  const label = { auto: t("settings.player.dataSaverAuto"), on: t("settings.player.dataSaverOn"), off: t("settings.player.dataSaverOff") };
  return (
    <ChoiceRow
      icon={<Gauge className="h-[18px] w-[18px]" strokeWidth={2} />}
      title={t("settings.player.dataSaver")}
      hint={t("settings.player.dataSaverHint")}
      status={mode === "auto" ? (cap === null ? t("settings.player.dataSaverNowFull") : t("settings.player.dataSaverNowCap", { height: cap })) : undefined}
      value={mode}
      onChange={setMode}
      options={DATA_SAVER_MODES.map((id) => ({ id, label: label[id] }))}
    />
  );
}
