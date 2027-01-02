// The contract of `window.hibiki`: what the renderer may ask of the backend. Shared so the
// Electron preload (src/preload/index.ts) is checked against it, and so another platform can
// implement the same surface without going through Electron IPC.
import type { NativePlayer } from "./nativePlayer";
import type { TitleSupplement } from "./mergeTitle";
import type {
  BackupRestoreLabels,
  BackupRestoreResult,
  DownloadKey,
  LegacySource,
  MigrationFind,
  MigrationPair,
  MigrationReport,
  MigrationTitle,
  NetworkConfig,
  TrafficSnapshot,
  AnimeTitle,
  AppUpdate,
  ReleaseNotes,
  CachedAnimeEntry,
  CachedPlaybackGroupsEntry,
  DailyActivity,
  StatsEpisode,
  TitleRatingEntry,
  DeepLinkTarget,
  DiscordPresence,
  DownloadedEpisode,
  DownloadedEpisodeFile,
  SourceRecommendations,
  SyncCandidate,
  SyncPairingInfo,
  SyncPairMode,
  SyncDevice,
  ActiveDownload,
  DownloadProgress,
  DownloadRequest,
  InstalledVersions,
  RatingSyncResult,
  LibraryEntry,
  MarketplaceExtension,
  PlaybackGroup,
  Episode,
  PlayerLink,
  PlayerLinkPreference,
  SkipTimesResult,
  TitleLogo,
  EpisodeBell,
  NewEpisodeNotice,
  StoredEpisodeNotice,
  RepositoryFetchResult,
  SearchFilterCatalog,
  SearchRequest,
  SourceAccount,
  SourceComment,
  SourceNotification,
  EpisodeSubscription,
  CommentSort,
  SourceInfo,
  MissingSources,
  SourceLibraryEntry,
  SourceReview,
  TitleExtras,
  TrackerAccount,
  TrackerEntryChange,
  TrackerId,
  TrackerImportProgress,
  TrackerImportPlan,
  TrackerImportReport,
  TrackerPushStatus,
  TrackerWatchTarget,
  TrackerLink,
  TrackerListEntry,
  TrackerMedia,
  TrackerMediaDetails,
  UpdateDownloadProgress,
  WatchProgress,
  EpisodeKey,
  HistoryRow,
  HistoryFrame,
  XpEvent,
  MemorySnapshot,
} from "@shared/types";

export interface LogEntry {
  time: number;
  level: "debug" | "info" | "warn" | "error";
  scope: string;
  message: string;
}

/** A button of the picture-in-picture window. */
export type PipAction = "previous" | "toggle" | "next" | "audioOnly";

export interface PipState {
  enabled: boolean;
  playing: boolean;
  hasPrevious: boolean;
  hasNext: boolean;
  /** The video's own size, for the window's shape. */
  width?: number;
  height?: number;
  /** The buttons' names, in the app's language. */
  labels: Record<"previous" | "next" | "play" | "pause" | "audioOnly", string>;
}

export interface HibikiApi {
  /** New-episode notices: checks what is due, the title page's bell, and what was found (the bell's list). */
  newEpisodes?: {
    checkDue(): Promise<NewEpisodeNotice[]>;
    /** What the checks found in the last month, newest first. */
    list(): Promise<StoredEpisodeNotice[]>;
    markRead(ids: number[]): Promise<void>;
    getBell(sourceId: string, animeId: string): Promise<EpisodeBell>;
    setBell(sourceId: string, animeId: string, bell: EpisodeBell): Promise<void>;
    /** Shows the notices (texts are the renderer's, in the app's language); whether they could be. */
    notify?(items: Array<{ key: string; title: string; text: string; url: string }>, labels: { channel?: "site"; channelName: string; summary: string }): Promise<boolean>;
    /** Asks for the notification permission where it is missing; once that is answered, whether notices are allowed. */
    ensurePermission?(): Promise<boolean>;
    /** Opens the system's notification settings of the app. */
    openNotificationSettings?(): Promise<void>;
  };
  sources: {
    list(): Promise<SourceInfo[]>;
    search(sourceId: string, request: SearchRequest, requestId?: string): Promise<AnimeTitle[]>;
    cancelSearch(requestId: string): void;
    latest(sourceId: string, limit: number): Promise<AnimeTitle[]>;
    /**
     * The title's details. With `extras: false`, a source that hands titles out in parts answers
     * with the title alone and `extrasPending` set - `titleExtras` fetches the rest, so a slow
     * request for it never holds a page back. Any other source answers in full either way.
     */
    getById(sourceId: string, id: string, options?: { extras?: boolean }): Promise<AnimeTitle>;
    /** What `getById(..., { extras: false })` left out; null when the source has nothing to add. */
    titleExtras(sourceId: string, id: string): Promise<TitleExtras | null>;
    cachedTitles(keys: Array<{ sourceId: string; animeId: string }>): Promise<Record<string, CachedAnimeEntry>>;
    cachedPlaybackGroups(sourceId: string, titleId: string): Promise<CachedPlaybackGroupsEntry | null>;
    /** A source that can lists its seasons alone, `pending`: their episodes come from groupEpisodes. */
    playbackGroups(sourceId: string, titleId: string): Promise<PlaybackGroup[]>;
    groupEpisodes(sourceId: string, titleId: string, groupId: string): Promise<Episode[]>;
    playerLinks(sourceId: string, titleId: string, groupId: string, episodeId: string, preference?: PlayerLinkPreference): Promise<PlayerLink[]>;
    resolvePlayerLink(link: PlayerLink, options?: { dataSaver?: boolean }): Promise<PlayerLink[]>;
    /** Opening/ending times from AniSkip for an episode its source marks none in. */
    skipTimes(sourceId: string, animeId: string, episodeNumber: number, durationMs: number, knownMalId?: number | null): Promise<SkipTimesResult>;
    /** The logo of the title from the public Stremio catalogs (Kitsu anime addon, Cinemeta), or null: none known, or the catalogs unreachable. */
    titleLogo(sourceId: string, animeId: string): Promise<TitleLogo | null>;
    /** What trackers and Kitsu already told the app about the title, for the gaps in its card (mergeTitle); asks no one. */
    titleSupplements(sourceId: string, animeId: string): Promise<TitleSupplement[]>;
    filterCatalog(sourceId: string): Promise<SearchFilterCatalog>;
    /** What to watch next on this source, from what was watched on it. `sort` is the order its genre
     * searches use - the home screen's own. */
    recommendations(sourceId: string, sort?: string): Promise<SourceRecommendations>;
    // Account, and what an account unlocks. Answered only by sources declaring the matching
    // capability - see SourceCapability.
    account: {
      get(sourceId: string): Promise<SourceAccount | null>;
      login(sourceId: string, credentials: { login: string; password: string }): Promise<SourceAccount>;
      loginWeb(sourceId: string): Promise<SourceAccount>;
      logout(sourceId: string): Promise<void>;
    };
    comments: {
      list(sourceId: string, request: { animeId: string; parentId?: string | null; offset?: number; sort?: CommentSort }): Promise<SourceComment[]>;
      post(sourceId: string, request: { animeId: string; text: string; parentId?: string | null }): Promise<SourceComment>;
      /** 1 to like, -1 to dislike, 0 to take a vote back. */
      vote(sourceId: string, request: { commentId: string; vote: number }): Promise<boolean>;
      edit(sourceId: string, request: { commentId: string; text: string }): Promise<boolean>;
      remove(sourceId: string, request: { commentId: string }): Promise<boolean>;
    };
    notifications: {
      /** The latest of what the site told the account, newest first. */
      list(sourceId: string): Promise<SourceNotification[]>;
      read(sourceId: string, ids: string[]): Promise<boolean>;
    };
    /** The site's own notices about a title's new episodes. */
    subscription: {
      get(sourceId: string, animeId: string): Promise<EpisodeSubscription>;
      /** Follows this dub as well; with null, stops following the title altogether. */
      set(sourceId: string, animeId: string, groupId: string | null): Promise<EpisodeSubscription>;
    };
    reviews: {
      list(sourceId: string, request: { animeId: string; offset?: number }): Promise<SourceReview[]>;
      post(sourceId: string, request: { animeId: string; text: string; rating?: number | null }): Promise<SourceReview>;
    };
    // Values for the rows a source's manifest declares - the same store its script reads, so a
    // toggle flipped here is a value the source can act on. Declared keys only: a session token
    // lives in that store too, and this is not a way to read it.
    settings: {
      read(sourceId: string): Promise<Record<string, string>>;
      write(sourceId: string, key: string, value: string | null): Promise<void>;
    };
    listLibrary(sourceId: string): Promise<SourceLibraryEntry[]>;
    /** Brings what was watched on the site into the history here; how many episodes changed. `watchedShare`
     * is how much of an episode counts as watched. Nothing while the source's switch is off. */
    syncHistory(sourceId: string, watchedShare: number): Promise<number>;
    reportPlayback(sourceId: string, request: { videoId: string; positionSeconds: number; durationSeconds: number; watchedSeconds: number[] }): Promise<boolean>;
    pingOnline(sourceId: string): Promise<boolean>;
    syncLibraryEntry(sourceId: string, request: { animeId: string; category: string | null; rating?: number | null }): Promise<void>;
    repositories: {
      list(): Promise<string[]>;
      add(url: string): Promise<string[]>;
      remove(url: string): Promise<string[]>;
    };
    marketplace(urls: string[]): Promise<RepositoryFetchResult[]>;
    install(extension: MarketplaceExtension, originUrl: string): Promise<SourceInfo[]>;
    uninstall(id: string): Promise<SourceInfo[]>;
    installedVersions(): Promise<InstalledVersions>;
    onChanged(callback: () => void): () => void;
    /** Opens the site in a window for the person to pass its Cloudflare check (the page named by a
     * source error, see shared/cloudflare.ts); true once passed, false if the window was closed
     * first. Later requests to the site carry the clearance. */
    solveChallenge(url: string): Promise<boolean>;
    /** Opens the site in a window until the person closes it (a check nobody recognises, a sign-in; the
     * page named by a source error, see siteCheckError in shared/cloudflare.ts), then keeps every cookie
     * it left and the window's User-Agent for the source's requests. True once closed, false if nothing
     * could be read from the window. */
    openSite(url: string): Promise<boolean>;
    /** Sources the library, history and ratings here use that are not installed - offered after a
     * sync brings in another device's titles - with where each can be installed from. */
    missingSources(): Promise<MissingSources>;
    /** Moving titles off the old JS sources (core/api/sourceMigration.ts). */
    migration: {
      legacySources(): Promise<LegacySource[]>;
      legacyTitles(sourceId: string): Promise<MigrationTitle[]>;
      find(targetId: string, anime: AnimeTitle): Promise<MigrationFind>;
      apply(fromId: string, toId: string, pairs: MigrationPair[]): Promise<MigrationReport>;
    };
  };
  ratings: {
    get(sourceId: string, animeId: string): Promise<number | null>;
    set(sourceId: string, animeId: string, rating: number | null): Promise<RatingSyncResult>;
    list(): Promise<TitleRatingEntry[]>;
  };
  profile: {
    setBanner(bytes: ArrayBuffer, mimeType: string): Promise<string>;
    clearBanner(): Promise<void>;
    /**
     * Where the renderer loads a banner from, for a platform without desktop's hibiki-profile://
     * protocol (Android). Absent on desktop.
     */
    bannerUrl?(filename: string): string;
  };
  library: {
    list(): Promise<LibraryEntry[]>;
    upsert(entry: LibraryEntry): Promise<void>;
    remove(sourceId: string, animeId: string): Promise<void>;
  };
  progress: {
    get(sourceId: string, titleId: string, episodeId: string): Promise<WatchProgress | null>;
    upsert(progress: WatchProgress): Promise<void>;
    listHistory(limit: number): Promise<HistoryRow[]>;
    listThumbnails(keys: EpisodeKey[]): Promise<HistoryFrame[]>;
    listRecent(limit: number): Promise<WatchProgress[]>;
    listForAnime(sourceId: string, titleId: string): Promise<WatchProgress[]>;
    listDailyActivity(days: number): Promise<DailyActivity[]>;
    /** Non-imported progress for titles with at least one locally watched episode, including unfinished episodes. */
    listForStats(): Promise<StatsEpisode[]>;
    removeForAnime(sourceId: string, titleId: string): Promise<void>;
    removeEpisode(sourceId: string, titleId: string, episodeId: string): Promise<void>;
    saveThumbnail(sourceId: string, titleId: string, episodeId: string, dataUrl: string, positionMs?: number): Promise<void>;
  };
  player: {
    registerHeaders(url: string, headers: Record<string, string> | null | undefined): Promise<string>;
    registerHeaderOrigin(sessionId: string, url: string): Promise<boolean>;
    unregisterHeaders(sessionId: string): Promise<void>;
    resolveStreamUrl(url: string, headers: Record<string, string> | null | undefined): Promise<string>;
    /** Only on hosts that play through a stream proxy (Android): the URL the player should request
     * for `url` under a session from registerHeaders. Absent on desktop, where headers are injected
     * at the session level and URLs are loaded as they are. */
    streamUrl?(sessionId: string, url: string): string;
    captureFrame(rect: { x: number; y: number; width: number; height: number }): Promise<string | null>;
    /** Opens connections (DNS, TCP, TLS - no content) to these origins ahead of playback, kept in
     * the network client's pool for its idle lifetime. Fire and forget. */
    preconnect(origins: string[]): void;
    /** The native player (mpv), on the phone and on Windows. Absent elsewhere, where the page plays everything itself. */
    native?: NativePlayer;
  };
  discord: {
    setEnabled(enabled: boolean): Promise<void>;
    updatePresence(presence: DiscordPresence): Promise<void>;
    setIdlePresence(): Promise<void>;
    clearPresence(): Promise<void>;
  };
  window: {
    unmaximizeForDrag(cursorX: number): void;
    minimize(): void;
    toggleMaximize(): void;
    close(): void;
    isMaximized(): Promise<boolean>;
    onMaximizedChanged(callback: (maximized: boolean) => void): () => void;
    /** The window is in the system's full screen (macOS hides its window buttons there). */
    isFullScreen(): Promise<boolean>;
    onFullScreenChanged(callback: (fullScreen: boolean) => void): () => void;
  };
  /**
   * Syncing the library, progress, ratings and xp between a computer and a phone on the same network
   * (core/sync). The computer is the one that waits (pairing, answering); the phone finds it, pairs
   * with its code and syncs. Each side only has its own half of the methods.
   */
  sync: {
    devices(): Promise<SyncDevice[]>;
    remove(deviceId: string): Promise<void>;
    /** Something changed: the paired devices, data a sync brought in, or the pairing window (a new code, or closed). */
    onChanged(callback: (what: "devices" | "data" | "pairing") => void): () => void;
    /** Open a pairing window and get the code to show. The code is replaced every couple of minutes. */
    startPairing?(): Promise<SyncPairingInfo>;
    stopPairing?(): Promise<void>;
    /** The pairing window that is open and its current code, or null once it has closed. */
    pairingInfo?(): Promise<SyncPairingInfo | null>;
    /** Computers running hibiki on this network (other than this one). */
    discover?(): Promise<SyncCandidate[]>;
    /** Pair with a found computer using its code. Rejects with a message ending in the error code ("bad-code"...). */
    pair?(candidate: SyncCandidate, code: string, mode: SyncPairMode): Promise<SyncDevice>;
    /** Sync now with the computers this device reaches out to. Rejects when `deviceId` could not be
     * synced with; without one, only when none could. */
    syncNow?(deviceId?: string): Promise<void>;
  };
  updates: {
    /** The newer release to offer, or null when there is none. Rejects when that could not be found out. */
    check(): Promise<AppUpdate | null>;
    downloadAndInstall(update: AppUpdate): Promise<void>;
    /** The running version's release notes from GitHub; null when it has no release. Rejects when GitHub can't be reached. */
    releaseNotes(): Promise<ReleaseNotes | null>;
    openRelease(url: string): Promise<void>;
    onProgress(callback: (progress: UpdateDownloadProgress) => void): () => void;
    /**
     * Android only: the system's "install unknown apps" permission, which an in-app update needs.
     * `downloadAndInstall` fails with code "permission-needed" without it; asking is the UI's job,
     * since it can explain why first.
     */
    installPermission?: { granted(): Promise<boolean>; request(): Promise<boolean> };
  };
  zoom: {
    set(factor: number): void;
    get(): number;
  };
  /** `process.platform` of the host ("android" on the phone). */
  platform: "aix" | "android" | "darwin" | "freebsd" | "haiku" | "linux" | "openbsd" | "sunos" | "win32" | "cygwin" | "netbsd";
  /**
   * The phone the app runs on: present only on Android, where the mobile layout uses it. Desktop has
   * no such surface (its window chrome lives in `window` above).
   */
  device?: {
    /** The system Back key/gesture. The app decides what it does; see lib/backButton.ts. */
    onBack(callback: () => void): () => void;
    /** Leaves to the launcher, keeping the app alive - Back on the first screen. */
    minimize(): void;
    setSystemBars(options: { hidden?: boolean; style?: "light" | "dark" }): Promise<void>;
    keepAwake(on: boolean): Promise<void>;
    setOrientation(orientation: "landscape" | "portrait" | "sensor" | "auto"): Promise<void>;
    /**
     * Work that has to go on with the app in the background (downloads): shown as a notification,
     * and the app kept alive while it runs. null ends it.
     */
    setBackgroundWork(work: { title: string; text?: string; progress?: number } | null): Promise<void>;
    /** Picture in picture - the player in a small window over other apps. Absent where unsupported. */
    pip?: {
      /** The player's state: the window's buttons and shape; enabled while a video is on screen. */
      update(state: PipState): void;
      enter(): Promise<boolean>;
      onAction(callback: (action: PipAction) => void): () => void;
      onModeChange(callback: (active: boolean) => void): () => void;
    };
  };
  app: {
    getVersion(): Promise<string>;
    /** Bytes in the web view's HTTP cache (posters, scripts). Desktop only. */
    httpCacheSize?(): Promise<number>;
    /** Empties the web view's HTTP cache. Desktop only. */
    clearHttpCache?(): Promise<void>;
    /** The graphics card's name, and whether it is an NVIDIA RTX one (RTX Video Super Resolution). Desktop only. */
    gpu?(): Promise<{ name: string; nvidiaRtx: boolean }>;
    relaunch(): void;
    getHardwareAcceleration(): Promise<boolean>;
    /** Takes effect on the next start. */
    setHardwareAcceleration(enabled: boolean): Promise<void>;
    /** Desktop only: reopen the window where it was closed. */
    getRememberWindow(): Promise<boolean>;
    setRememberWindow(enabled: boolean): Promise<void>;
    onDeepLinkWatch(callback: (target: DeepLinkTarget) => void): () => void;
  };
  network: {
    /** Settings > Network, handed over at start and on every change. */
    configure(config: NetworkConfig): Promise<void>;
    /** Forgets every Cloudflare clearance, so sources pass the check anew. */
    resetCloudflare(): Promise<void>;
    traffic(): Promise<TrafficSnapshot>;
    /** Bytes of source pages kept on disk for revalidation (core/extensions/httpCache.ts). */
    sourceCacheSize(): Promise<number>;
    clearSourceCache(): Promise<void>;
    /** Phone only: whether the network is metered (mobile data), now and on every change. */
    onMeteredChange?(callback: (metered: boolean) => void): () => void;
  };
  logs: {
    /** Resolves the written path, or null if the save dialog was cancelled (Android: handed to the share sheet, always null). */
    export(): Promise<string | null>;
    recent(limit?: number): Promise<LogEntry[]>;
    openFolder(): void;
    /** Per-process memory; `record` also writes it into the log. */
    memory(record?: boolean): Promise<MemorySnapshot>;
    append(level: LogEntry["level"], scope: string, message: string): void;
  };
  backup: {
    chooseDestination?(): Promise<string | null>;
    create(localStorageEntries: Record<string, string>, destination?: string): Promise<string | null>;
    restore(labels?: BackupRestoreLabels): Promise<BackupRestoreResult | null>;
  };
  /**
   * List sites the library is mirrored to (AniList). Once signed in it runs by itself: a finished
   * episode raises the progress there, a category picked here sets the status there. Only forward,
   * and nothing is ever deleted on the tracker.
   */
  tracking: {
    account(tracker: TrackerId): Promise<TrackerAccount>;
    /** Opens the tracker's sign-in page in the system browser; the account arrives through onChanged
     * once the browser hands the redirect back to the app. */
    signIn(tracker: TrackerId): Promise<void>;
    signOut(tracker: TrackerId): Promise<void>;
    /** The signed-in account's whole list on the tracker, as the tracker has it. Kept on disk for
     * half a day; `refresh` asks the tracker now. Empty when signed out. */
    list(tracker: TrackerId, refresh?: boolean): Promise<TrackerListEntry[]>;
    /** One title on the tracker, with its synopsis. */
    media(tracker: TrackerId, mediaId: number): Promise<TrackerMediaDetails>;
    /** Writes status/episodes/score of the account's entry, as asked (lower episodes included);
     * creates the entry when the title is not on the list. */
    saveEntry(tracker: TrackerId, mediaId: number, change: TrackerEntryChange): Promise<void>;
    /** The title's link with the account's entry for it; a title in the library is linked first. */
    /** `find`: look for the title on the tracker even outside the library (the title page's dialog). */
    getLink(tracker: TrackerId, sourceId: string, animeId: string, find?: boolean): Promise<TrackerLink | null>;
    /** Edits the account's entry for a linked title, putting it on the list when it is not; the link
     * then counts as the person's (progress follows it outside the library too). */
    editLinked(tracker: TrackerId, sourceId: string, animeId: string, change: TrackerEntryChange): Promise<TrackerLink | null>;
    search(tracker: TrackerId, query: string): Promise<TrackerMedia[]>;
    /** Links the title to `mediaId` by hand, or unlinks it (null). */
    setLink(tracker: TrackerId, sourceId: string, animeId: string, mediaId: number | null): Promise<TrackerLink | null>;
    /** Turns writing to the account on its own on or off (the list, imports and edits by hand stay). */
    setSync(tracker: TrackerId, on: boolean): Promise<void>;
    /** Deletes the title's entry from the account's list and stops syncing the title (it is unlinked). */
    removeFromList(tracker: TrackerId, sourceId: string, animeId: string): Promise<TrackerLink | null>;
    setFavourite(tracker: TrackerId, sourceId: string, animeId: string, favourite: boolean): Promise<TrackerLink | null>;
    /** Brings the account's lists into the library, finding each title on `sourceId`. */
    importLibrary(tracker: TrackerId, sourceId: string): Promise<TrackerImportReport>;
    /** The same worked out without changing anything, from an account's lists or an exported file (a
     * MyAnimeList XML or JSON list); applyImport then carries it out. */
    prepareImport(from: { tracker: TrackerId } | { fileName: string; content: string }, sourceId: string): Promise<TrackerImportPlan>;
    applyImport(planId: number): Promise<TrackerImportReport>;
    /** What of the app's own writes has not got through, and when the last one did. */
    pushStatus(tracker: TrackerId): Promise<TrackerPushStatus>;
    /** Tries the ones that have not got through again now. */
    retryPushes(tracker: TrackerId): Promise<void>;
    resolveHeldPushes(tracker: TrackerId, accountId: number, action: "discard" | "recalculate"): Promise<void>;
    /** Finds a list entry's title on `sourceId` to watch it; a title found for sure is linked to the entry. */
    watchTarget(tracker: TrackerId, mediaId: number, sourceId: string): Promise<TrackerWatchTarget>;
    onImportProgress(callback: (progress: TrackerImportProgress) => void): () => void;
    /** Something of `tracker` changed: its account, a link, its list. */
    onChanged(callback: (tracker: TrackerId) => void): () => void;
  };
  xp: {
    count(): Promise<number>;
    list(): Promise<XpEvent[]>;
    record(kind: string, xp: number, createdAt: number): Promise<void>;
    clear(): Promise<void>;
  };
  downloads: {
    start(request: DownloadRequest): Promise<void>;
    pause(sourceId: string, animeId: string, episodeId: string): Promise<void>;
    /** Goes on with a paused one; starts one that waits for Wi-Fi without it. */
    resume(sourceId: string, animeId: string, episodeId: string): Promise<void>;
    cancel(sourceId: string, animeId: string, episodeId: string): Promise<void>;
    list(): Promise<DownloadedEpisode[]>;
    retrySubtitles(key: DownloadKey): Promise<boolean>;
    /** What is queued, running or paused right now, in the order it was asked for. */
    active(): Promise<ActiveDownload[]>;
    remove(sourceId: string, animeId: string, episodeId: string): Promise<void>;
    getForEpisode(sourceId: string, animeId: string, episodeId: string): Promise<DownloadedEpisodeFile | null>;
    /** Roughly how many bytes an episode takes through this link; null when the stream does not tell. */
    estimateSize(link: PlayerLink): Promise<number | null>;
    /** Where the page loads a downloaded file from, where that is not the desktop's
     * `hibiki-download:` scheme (Android: its local server). */
    fileUrl?(filePath: string): string;
    onProgress(callback: (progress: DownloadProgress) => void): () => void;
  };
}
