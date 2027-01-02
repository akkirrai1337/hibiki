// Shared IPC contract types, mirrored from the Android app's Kotlin models
// (hibiki/parsers/.../model/Models.kt) so extension output needs no reshaping
// between main and renderer.
import type { UpdateKind } from "./appUpdateSelection";

export type AnimeType = "tv" | "ova" | "ona" | "movie" | "special" | string;
export type AnimeStatus = "ongoing" | "released" | "announced" | string;

export interface BackupRestoreLabels {
  title: string;
  detail: string;
  cancel: string;
  apply: string;
  saveCurrent: string;
  archive: string;
  current: string;
  titles: string;
  watched: string;
  unavailable: string;
  pairedDevices: string;
  locale: string;
}

export type BackupRestoreResult = { localStorage: Record<string, string> } | { saveCurrentFirst: true };

// A lightweight cross-reference to another title on the *same* source (no sourceId of its own -
// Android's DetailsScreen resolves it against whichever source is currently active, see
// RelatedAnimeTitle in Models.kt). Used for both relatedAnime/franchiseAnime (prequels, sequels,
// side stories - merged into one "related" section, see anime.$sourceId.$animeId.tsx) and
// similarAnime (recommendations).
export interface RelatedAnimeTitle {
  id: string;
  title: string;
  posterUrl?: string | null;
  type?: AnimeType | null;
  year?: number | null;
  episodeCount?: number | null;
  status?: AnimeStatus | null;
}

// One title's rating from one particular ratings site (Shikimori, MAL, Kinopoisk, ...) - a source
// can carry several at once (see toRatings() in e.g. yummy-anime.js), same shape as Android's own
// TitleRating in Models.kt.
export interface TitleRating {
  source: string;
  value: number;
  votes?: number | null;
}

/** One size of a title's poster - see AnimeTitle.posterVariants. */
export interface PosterVariant {
  url: string;
  /** The picture's width in pixels. */
  width: number;
}

export type AnimeOrigin = "manga" | "web_manga" | "light_novel" | "web_novel" | "novel" | "visual_novel" | "game" | "original" | "other";

export interface AiringSeason {
  name: "winter" | "spring" | "summer" | "fall";
  year: number;
}

export interface AnimeTitle {
  /** Explicit MAL identity when carried by the source or an imported library title. */
  malId?: number | null;
  id: string;
  sourceId: string;
  russianName?: string | null;
  englishName?: string | null;
  originalName?: string | null;
  synonyms?: string[];
  year?: number | null;
  type?: AnimeType | null;
  episodeCount?: number | null;
  availableEpisodeCount?: number | null;
  posterUrl?: string | null;
  /** The same poster in other sizes, where the source has them. Cards and thumbnails take the
   * smallest that is still sharp at their size (srcset); posterUrl stays the largest, for the
   * title page and the hero. */
  posterVariants?: PosterVariant[] | null;
  /** A wide picture of the title from its source, for the page's header. */
  backdropUrl?: string | null;
  /** Who made it (studios), as the source names them. */
  studios?: string[];
  /** Stills from the title as a whole - not from any one episode. Only some sources have them. */
  screenshots?: string[];
  /** This title's own page on the source's website, when the source supplies one. Only it can: an
   * id here is whatever that source identifies titles by, which is often not what its URLs use. */
  pageUrl?: string | null;
  status?: AnimeStatus | null;
  description?: string | null;
  nextEpisodeAt?: number | null;
  genres?: string[];
  ratings?: TitleRating[];
  ageRating?: string | null;
  directors?: string[];
  /** One episode's length (a film's whole). */
  durationMinutes?: number | null;
  /** What it was made from. */
  source?: AnimeOrigin | null;
  /** The season it started airing in. */
  season?: AiringSeason | null;
  relatedAnime?: RelatedAnimeTitle[];
  franchiseAnime?: RelatedAnimeTitle[];
  similarAnime?: RelatedAnimeTitle[];
  /**
   * Set by a source that hands the title out in two parts (Provider.getById(id, "core")): the
   * similar titles are not in this one, `sources.titleExtras` brings them. A source that sends
   * everything at once never sets it.
   */
  extrasPending?: boolean;
}

/** The part of a title that may arrive after the rest (AnimeTitle.extrasPending). */
export interface TitleExtras {
  similarAnime: RelatedAnimeTitle[];
}

export interface Episode {
  id: string;
  number: number;
  title?: string | null;
  /** When it came out, in ms since the epoch, as the source dates it. */
  airedAt?: number | null;
  /** Marked by the source as filler, outside the story. */
  filler?: boolean;
  /** Who released this episode: a dub or fansub team. */
  team?: string | null;
  summary?: string | null;
  previewUrl?: string | null;
}

export interface PlaybackGroup {
  id: string;
  title: string;
  episodes: Episode[];
  qualityLabel?: string | null;
  /** Listed without its episodes yet (an APK source's season): they come from sources.groupEpisodes.
   * Any episodes it holds meanwhile are an earlier copy, standing in until those arrive. */
  pending?: boolean;
}

// "DIRECT_DASH" has no Android equivalent in PlayerType (source extensions never return it
// directly) - Android instead carries an internal PlaybackStreamType.DASH assigned only *after*
// a resolver resolves an EMBED link (see PlayerScreen.kt), decoupled from the network-facing
// PlayerLink model. This app reuses PlayerLink end-to-end for both raw and resolved links (see
// runtime.ts's resolveEmbedLinks), so the same distinction is made here instead: "DIRECT_DASH"
// only ever appears on a link a resolver produced (e.g. extractors/aksor.js), never one a source's
// own getPlayerLinks() returns.
export type PlayerLinkType = "DIRECT_HLS" | "DIRECT_MP4" | "DIRECT_DASH" | "EMBED";

// `type`, not `kind` - matches what every source/resolver actually emits (yummy-anime.js,
// kodik.js, ...) and Android's own PlaybackSegment (WatchModels.kt) - confirmed live against a
// real getPlayerLinks() response, where segments come back as {"type":"ENDING",...}.
export interface VideoSegment {
  type: "OPENING" | "ENDING" | "UNKNOWN";
  startMs: number;
  endMs: number;
}

/** The title page's bell for new-episode notices: "auto" follows the library (an ongoing in
 * "Watching"), "on" and "off" are the person's own word. */
export type EpisodeBell = "auto" | "on" | "off";

/** New episodes of one title in the dub it is watched in (core/newEpisodes). */
export interface NewEpisodeNotice {
  sourceId: string;
  animeId: string;
  title: string;
  posterUrl: string | null;
  groupId: string;
  groupTitle: string;
  /** The first new one, opened from the notice. */
  episodeId: string;
  numbers: number[];
}

/** A new-episode notice as kept for the bell's list (a month). */
export interface StoredEpisodeNotice extends NewEpisodeNotice {
  id: number;
  createdAt: number;
  read: boolean;
}

/** AniSkip's openings and endings for an episode (core/skipTimes.ts), and the MAL id they were
 * looked up by - kept by the renderer so the next episode skips the AniList lookup. */
export interface SkipTimesResult {
  malId: number | null;
  segments: VideoSegment[];
}

/**
 * The artwork of a title (core/titleLogo.ts): its logo (null when there is none), the logo's width over
 * its height when known, and a wide background picture for the page's header (null when there is none).
 */
export interface TitleLogo {
  url: string | null;
  aspect: number | null;
  background: string | null;
}

export interface SubtitleTrack {
  url: string;
  label?: string | null;
  language?: string | null;
  headers?: Record<string, string> | null;
}

export interface PlayerLink {
  url: string;
  type: PlayerLinkType;
  quality?: string | null;
  headers?: Record<string, string> | null;
  playerName?: string | null;
  translation?: string | null;
  // Which sound this stream has, when a player serves one episode of one dub as several streams
  // that differ only in audio (Alloha's audio tracks). Picked in the player's settings.
  audioTrack?: string | null;
  segments?: VideoSegment[];
  videoId?: string | null;
  audioUrl?: string | null;
  audioHeaders?: Record<string, string> | null;
  subtitles?: SubtitleTrack[];
  /** How long this stream's URL keeps working after being handed out (its CDN token), as the player's
   * resolver declares it (its manifest's `streamLifetimeMs`). Unset: the app's cautious default. */
  tokenLifetimeMs?: number | null;
  /** An EMBED of a built-in source: its video extension opens it, not an installed resolver. `episodeId`
   * is there for a player that is looked up among its episode's, not opened by its page's address. */
  resolver?: { sourceId: string; player: string; hosterName: string; episodeId?: string | null } | null;
}

/** DNS-over-HTTPS provider for the desktop app's requests; "off" uses the system's DNS. */
export type DohProvider = "off" | "cloudflare" | "google" | "adguard";

/** Settings > Network as the host and core apply them. */
export interface NetworkConfig {
  /** Episode downloads running at once, 1-4. */
  maxDownloads: number;
  /** How long one source request may take before it counts as failed. */
  requestTimeoutMs: number;
  /** "http://host:port" (or https://, socks5://), with an optional user:password@; empty for a direct connection. */
  proxy: string;
  /** Desktop only. */
  doh: DohProvider;
  /** Episode downloads wait: only Wi-Fi is allowed, and there is none right now. */
  downloadsWaitForWifi: boolean;
  /** Episode downloads step aside: the player is running out of video. */
  downloadsYield: boolean;
}

/** What a queued download waits for besides its turn. */
export type DownloadWaiting = "wifi" | "player";

/** Bytes downloaded since the app started, by what they were for; null where the host can't tell. */
export interface TrafficBucket {
  purpose: string;
  domain: string;
  requests: number;
  hits: number;
  retries: number;
  errors: number;
  transferred: number;
  decoded: number;
  unknownSize: number;
}

export interface TrafficSnapshot {
  /** Session totals. transferred is a lower bound when unknownSize is positive. */
  breakdown?: TrafficBucket[];
  data: number;
  images: number | null;
}

export interface DownloadRequest {
  sourceId: string;
  animeId: string;
  groupId: string;
  episodeId: string;
  episodeNumber: number;
  animeTitle: string;
  episodeLabel: string;
  // Matched exactly against a candidate PlayerLink's own `quality` (see downloads.ts's
  // selectPlayerLink) - unset falls back to the previous "best available" pick.
  quality?: string | null;
  // The link's player (an APK source's hoster, a site's mirror), matched together with `quality`:
  // two players can each offer a "1080p".
  playerName?: string | null;
  /** Started on purpose without waiting for Wi-Fi, whatever the setting says. */
  anyNetwork?: boolean;
}

/** A subtitle track saved beside a downloaded episode, already converted to WebVTT. */
export interface DownloadedSubtitle {
  filePath: string;
  label: string;
  language: string | null;
}

export interface MissingDownloadSubtitle {
  index: number;
  label: string;
  language: string | null;
  playerName: string | null;
  translation: string | null;
}

/**
 * The other files of a downloaded episode whose stream was more than one file: the separate audio
 * track, and the fMP4 init segment each stream's fragments need in front of them.
 */
export interface DownloadedParts {
  videoInit?: string;
  audio?: string;
  audioInit?: string;
}

/** What playback needs to know about a downloaded episode. */
export interface DownloadedEpisodeFile {
  filePath: string;
  durationMs: number | null;
  quality: string | null;
  subtitles: DownloadedSubtitle[];
  parts: DownloadedParts;
  /** The download is on record, but its video (or a part it cannot play without) is not on the disk. */
  missing?: true;
}

// A finished download, as listed on the "Downloaded episodes" screen - `animeTitle`/`animePosterUrl`
// come along from cachedAnime (see main/offlineCache.ts) so that screen doesn't need a live,
// per-title round trip to the source just to render a poster grid of stuff already on disk.
export interface DownloadedEpisode {
  sourceId: string;
  animeId: string;
  groupId: string;
  episodeId: string;
  episodeNumber: number;
  episodeLabel: string;
  filePath: string;
  fileSizeBytes: number;
  durationMs: number | null;
  downloadedAt: number;
  animeTitle: string;
  animePosterUrl: string | null;
  missing?: true;
  missingSubtitles?: string[];
}

/** Which download - see shared/downloadKey.ts for why the episode id alone is not enough. */
export interface DownloadKey {
  sourceId: string;
  animeId: string;
  episodeId: string;
}

/** A download still under way - waiting its turn, running or paused - as the downloads panel lists
 * it; everything needed to start it again is here too. */
export interface ActiveDownload extends DownloadKey {
  groupId: string;
  episodeNumber: number;
  animeTitle: string;
  episodeLabel: string;
  quality: string | null;
  playerName: string | null;
  status: "queued" | "downloading" | "paused";
  percent: number;
  /** Only while queued: what holds it besides its turn. */
  waiting?: DownloadWaiting;
  playlistChanged?: true;
}

export interface DownloadProgress extends DownloadKey {
  status: "queued" | "downloading" | "paused" | "done" | "error" | "unsupported" | "cancelled";
  percent?: number;
  /** Only while queued: what holds it besides its turn. */
  waiting?: DownloadWaiting;
  filePath?: string;
  message?: string;
  request?: DownloadRequest;
  missingSubtitles?: string[];
  playlistChanged?: true;
}

export type SourceCapability =
  | "LATEST_RELEASES"
  | "PLAYBACK"
  | "RELATED_TITLES"
  | "SIMILAR_TITLES"
  // What a source can do once someone is signed in to it. Each one gates a piece of UI, so a
  // source that declares nothing here looks exactly as it does today.
  | "ACCOUNT"
  | "COMMENTS"
  | "REVIEWS"
  | "LIBRARY_SYNC"
  // Reports watching itself - an episode counted and the minutes actually spent in it - to the
  // account, rather than only what is in a list.
  | "ACTIVITY_SYNC"
  // Brings what was watched on the site into this app's history.
  | "HISTORY_SYNC"
  // What the site tells the account: new episodes of the dubs it follows, answers to its comments.
  | "NOTIFICATIONS";

/**
 * One row on a source's settings page, as the source itself declares it.
 *
 * The app renders these without knowing which source it is looking at - it understands field
 * types, not source names. "ACCOUNT" is the one that is not a value at all: it stands for the
 * sign-in block, which the app draws itself from the source's login/logout/getAccount methods.
 */
export type SourceSettingType =
  | "ACCOUNT"
  // Like TOGGLE, but the app knows what it means: turning it on is the moment two libraries that
  // already disagree have to be reconciled, and that is a question only the person can answer. A
  // type rather than a well-known key, so the screen still knows nothing about any one source.
  | "LIBRARY_SYNC"
  // Like TOGGLE, and known to the app for the same reason as LIBRARY_SYNC: it decides whether
  // watching is reported at all, which the player has to be able to ask without knowing the
  // source.
  | "ACTIVITY_SYNC"
  // Like TOGGLE, and known to the app as the one that does the bringing in.
  | "HISTORY_SYNC"
  | "TOGGLE"
  | "TEXT"
  | "SELECT"
  // Any number of `options`; its value (and default) is the text of a JSON array of their ids.
  | "MULTI_SELECT";

export interface SourceSetting {
  key: string;
  type: SourceSettingType;
  /** The fallback wording, in whatever language the source author wrote it. */
  title: string;
  description?: string | null;
  /**
   * The same two, per language tag, so a source's own rows are not stuck in one language while
   * the app around them is translated. Keyed by the tags the app uses ("ru", "uk", ...); a missing
   * one falls back to `title`/`description` above, which is why those stay required.
   */
  titleI18n?: Record<string, string> | null;
  descriptionI18n?: Record<string, string> | null;
  /** SELECT and MULTI_SELECT. */
  options?: SearchFilterOption[];
  /** Absent means off / empty. */
  default?: boolean | string;
  /**
   * ACCOUNT only, and all optional - a source whose site doesn't call its own two fields "login"
   * and "password" (an email address, say) can say so instead of the app's generic wording
   * showing up in the login form. Same per-language shape as title/descriptionI18n above.
   */
  loginLabel?: string | null;
  loginLabelI18n?: Record<string, string> | null;
  passwordLabel?: string | null;
  passwordLabelI18n?: Record<string, string> | null;
  /**
   * ACCOUNT only. The scale this source's own rating actually runs on (its site's real 1-N) -
   * defaults to 10 when absent, but that was never a fact about every source, only the one the
   * host used to assume for all of them regardless of what RatingButton actually sent back.
   */
  ratingScale?: number;
  /**
   * ACCOUNT only, and both optional together - a source whose site has no simple login+password
   * API of its own (VK/Discord/Telegram buttons, a passkey, a CAPTCHA on the login form, whatever
   * that page actually asks for) points these at it instead. The host opens `webLoginUrl` in a
   * real window and, once a cookie named `webLoginSuccessCookie` shows up for it, hands that
   * domain's cookies to the source's own `loginWeb(cookiesJson)` - what they mean is entirely its
   * business. A source with these set gets a single "sign in on the site" button in place of the
   * login/password fields, not alongside them.
   */
  webLoginUrl?: string;
  webLoginSuccessCookie?: string;
}

/** Sources the data here (library, history, ratings) refers to but which are not installed. */
/** A source titles can move to from an old JS source (core/api/sourceMigration.ts). */
export interface MigrationTarget {
  id: string;
  name: string;
  iconUrl: string | null;
  lang: string | null;
  installed: boolean;
  /** Where to install it from, when it is not installed yet. */
  extension?: MarketplaceExtension;
  repositoryUrl?: string;
}

/** An old JS source the library, progress, ratings or downloads here still refer to. */
export interface LegacySource {
  id: string;
  name: string;
  iconUrl: string | null;
  lang: string | null;
  titleCount: number;
  /** The same site among `targets`, when one was recognised. */
  suggested: string | null;
  targets: MigrationTarget[];
}

/** One of an old source's titles, as the library remembers it. */
export interface MigrationTitle {
  animeId: string;
  anime: AnimeTitle;
  category: LibraryCategory | null;
}

/** A title looked for on the new source: a confident match, and the closest results to pick from. */
export interface MigrationFind {
  match: AnimeTitle | null;
  /** The match is as sure as a tracker import's; false = the same name, but no year to confirm it. */
  sure: boolean;
  candidates: AnimeTitle[];
}

export interface MigrationPair {
  /** The title on the old source. */
  animeId: string;
  /** Its counterpart on the new one. */
  target: AnimeTitle;
}

export interface MigrationReport {
  moved: number;
  /** Old ids whose move failed; they stay on the old source. */
  failed: string[];
  /** Watched or downloaded episodes the new source has no episode of that number for. */
  episodesUnmatched: number;
}

export interface MissingSources {
  /** Installable from a configured repository; one entry per APK package. */
  available: Array<{ extension: MarketplaceExtension; repositoryUrl: string }>;
  /** Ids no configured repository has. */
  unavailable: string[];
}

/** Who is signed in to a source, as far as the source is concerned. */
export interface SourceAccount {
  id: string;
  name: string;
  avatarUrl?: string | null;
  profileUrl?: string | null;
}

/** One row of a source account's own library, as the source reports it. */
export interface SourceLibraryEntry {
  animeId: string;
  title?: string | null;
  posterUrl?: string | null;
  category: LibraryCategory;
  rating?: number | null;
}

/** Newest first, oldest first, best rated first. */
export type CommentSort = "new" | "old" | "nice";

/** One thing a site tells its signed-in account. */
export interface SourceNotification {
  id: string;
  kind: "episode" | "comment" | "review";
  title: string;
  text: string;
  createdAt: number;
  read: boolean;
  /** The title it is about, in whatever form `getById` takes; null when it is about none. */
  animeId: string | null;
  /** Its own page on the site. */
  url: string | null;
}

/** The dubs of a title whose new episodes the site tells the account about. */
export interface EpisodeSubscription {
  groupIds: string[];
}

/** One episode from an account's watch history on its site. */
export interface SourceWatch {
  animeId: string;
  episodeId: string;
  episodeNumber: number;
  groupId: string | null;
  positionMs: number;
  durationMs: number;
  watchedAt: number;
}

export interface SourceComment {
  id: string;
  /** The author's account (SourceAccount.id), from a source whose comments can be edited: what is yours is told by it. */
  authorId?: string | null;
  authorName: string;
  authorAvatarUrl?: string | null;
  text: string;
  createdAt: number;
  /** Both sides separately, the way a site shows them - a host given only the difference could not
   * get back to "4 up, 1 down". */
  likes?: number;
  dislikes?: number;
  /** What the signed-in account already voted on this comment: 1, -1 or 0. Null while signed out,
   * which is not the same as having voted nothing. */
  viewerVote?: number | null;
  replyCount?: number;
  /** Set on replies, so a flat list can still be drawn as threads. */
  parentId?: string | null;
}

export interface SourceReview {
  id: string;
  authorName: string;
  authorAvatarUrl?: string | null;
  text: string;
  createdAt: number;
  rating?: number | null;
  likes?: number;
}

export interface SourceInfo {
  id: string;
  name: string;
  version: string;
  iconUrl?: string | null;
  lang?: string | null;
  /** Whether this installed source is marked 18+ by its manifest. */
  isNsfw: boolean;
  /** The orders its comments can be read in; absent where there is only one. */
  commentSorts?: CommentSort[];
  capabilities: SourceCapability[];
  /** Empty for every source that does not declare any - which is all of them until one does. */
  settings: SourceSetting[];
  /** The source's own homepage, from its manifest - the fallback for a title page's "open on site"
   * button when the source doesn't supply that specific title's own pageUrl (see AnimeTitle). */
  website?: string | null;
  /** Part of the app (shared/builtInSources.ts): switched on and off, never installed or removed. */
  builtIn?: boolean;
}

// A source-declared (id, display title) pair - options come from the source itself (e.g. its own
// genre list), never hardcoded on the client. Mirrors Android's SearchFilterOption.
export interface SearchFilterOption {
  id: string;
  title: string;
}

// What populates the filter panel for one source, fetched from the extension's getSettings().
// Filters are wholly the source's: the host has no notion of "genre" or "year", it draws whatever
// the source declares and hands the values back untouched.
export interface SearchFilterCatalog {
  sortOptions: SearchFilterOption[];
  filters: SearchFilterDef[];
}

/**
 * One source-defined filter; the control is drawn from `type`, and the chosen value goes back to the
 * source in SearchRequest.filters[id] with the shape below.
 *
 *   select    one option or none      -> "option-id"
 *   multi     any number of options   -> ["option-id", ...]
 *   tristate  include and/or exclude  -> { include: [...], exclude: [...] }
 *   text      free text               -> "typed text"
 *   range     numeric bounds          -> { from?: number, to?: number }   (min/max on the def)
 *
 * An unset filter is absent from the request, never an empty value.
 */
export interface SearchFilterDef {
  id: string;
  title: string;
  type: "select" | "multi" | "tristate" | "text" | "range";
  options?: SearchFilterOption[];
  min?: number;
  max?: number;
  /** `select` only: the options are sort orders that can also run backwards. The value is then
   * { include: [id] } for ascending and { exclude: [id] } for descending, instead of a plain id. */
  directional?: boolean;
}

export type FilterValue = string | string[] | { include: string[]; exclude: string[] } | { from?: number; to?: number };
export type FilterValues = Record<string, FilterValue>;

// A source not yet installed, as listed by a repository's index (core/marketplace.ts).
export interface MarketplaceExtension {
  id: string;
  name: string;
  version: string;
  author?: string | null;
  website?: string | null;
  iconUrl?: string | null;
  lang: string;
  capabilities: SourceCapability[];
  isNsfw: boolean;
  type: string; // "source"
  /** The APK file the source comes in. */
  manifestUrl: string;
  /** Set for an APK source (an Aniyomi extension, Android only): the package it comes in. One
   * package can hold several sources, each its own entry; they install and uninstall together. */
  apkPackage?: string;
}

export type RepositoryFetchResult =
  | { url: string; ok: true; extensions: MarketplaceExtension[] }
  | { url: string; ok: false; error: string };

/** A device this one syncs with (see core/sync). */
export interface SyncDevice {
  deviceId: string;
  name: string;
  lastSyncAt: number | null;
  pairedAt: number;
  /** This device syncs with that one itself (it entered that one's code); otherwise that one does. */
  connects: boolean;
}

/**
 * Whose data stays when two devices pair: both, joined ("merge"); this device's, replacing the other
 * one's entirely ("keep-here"); or the other one's, replacing this one's ("take-there").
 */
export type SyncPairMode = "merge" | "keep-here" | "take-there";

/** An open pairing window: the code to show now, when it is replaced by a new one, and when the window itself ends. */
export interface SyncPairingInfo {
  code: string;
  /** When this code stops working and the next one takes its place. */
  expiresAt: number;
  /** The latest the window stays open, whatever happens before. */
  closesAt: number;
}

/** A device found on the network that this one can pair with. */
export interface SyncCandidate {
  deviceId: string;
  name: string;
  host: string;
  port: number;
  kind: "computer" | "phone";
}

/** Why a title is recommended - shown under its card. */
export type RecommendationReason =
  | { kind: "similar"; to: string[] }
  | { kind: "genres"; genres: string[] }
  | { kind: "continues"; of: string };

export interface RecommendedTitle {
  anime: AnimeTitle;
  reason: RecommendationReason;
}

/** Recommendations from one source for what was watched on it (see core/recommendations). */
export interface SourceRecommendations {
  /** Titles on this source with enough episodes watched to count as liked. */
  seedCount: number;
  /** How many such titles recommendations need; `picks` stays empty below it. */
  neededSeeds: number;
  picks: RecommendedTitle[];
  /** The genres of what was watched and kept in the library, the most shared first (the home page's genre row follows them). */
  topGenres: string[];
  /** Later entries of watched titles' franchises: the next season, a sequel. */
  continuations: RecommendedTitle[];
  /** "Because you watched X" - from a single liked title on, unlike `picks`. */
  becauseYouWatched: BecauseYouWatchedRow[];
}

/** The source's own "similar" list for one recently watched title, minus what is not news. */
export interface BecauseYouWatchedRow {
  /** The watched title, only as much of it as its name and card need. */
  seed: AnimeTitle;
  titles: RecommendedTitle[];
}

export interface SearchRequest {
  query?: string;
  offset?: number;
  limit?: number;
  sort?: string;
  /** Values of the source's filters (SearchFilterDef), keyed by filter id. */
  filters?: FilterValues;
}

export type LibraryCategory = "watching" | "planned" | "completed" | "dropped" | "on_hold" | "favorite";

/**
 * What became of a rating beyond this machine.
 *
 * A score is always kept locally; whether it reached the source's account is a separate answer, and
 * one worth showing - a rating that never left looked exactly like one that did.
 */
export interface RatingSyncResult {
  synced: boolean;
  /** "unsupported": the source has no account library to rate into. "signed-out": it has one and
   * nobody is signed in. "failed": it was tried and the source refused or could not be reached. */
  reason?: "unsupported" | "signed-out" | "failed";
}

export interface LibraryEntry {
  animeId: string;
  sourceId: string;
  category: LibraryCategory;
  addedAt: number;
  anime: AnimeTitle;
}

export type EpisodeKey = Pick<WatchProgress, "sourceId" | "titleId" | "episodeId">;
export type HistoryRow = Omit<WatchProgress, "thumbnailDataUrl"> & { hasThumbnail: boolean };
export type HistoryFrame = EpisodeKey & { thumbnailDataUrl: string | null };

export interface WatchProgress {
  sourceId: string;
  titleId: string;
  episodeId: string;
  episodeNumber: number;
  // The playback group this episode was watched under - null for progress saved before this field
  // existed. Lets a "continue watching" card build a full `/watch/...` URL (which needs a group)
  // on its own instead of only ever linking to the anime detail page.
  groupId?: string | null;
  quality?: string | null;
  // The dub studio/player this episode was last watched through - preferred over the source's own
  // default link ordering when resuming, so a deliberately-picked dub sticks across episodes.
  translation?: string | null;
  playerName?: string | null;
  positionMs: number;
  durationMs: number;
  watched: boolean;
  updatedAt: number;
  // A JPEG data URL of the video frame at the moment playback last stopped (pause, or leaving the
  // episode) - see VideoPlayer's onCaptureThumbnail. Null until the first capture happens for this
  // episode, and always null for EMBED playback (no <video> element of our own to draw from).
  thumbnailDataUrl?: string | null;
  thumbnailPositionMs?: number | null;
  resumeState?: string | null;
  /** Saved positions that were available when this visit began. */
  resumeBasis?: string | null;
  // How much of this save actually played, measured by the player rather than inferred from how
  // far the position moved. Absent for callers that only move the position (marking an episode
  // watched from a list), which fall back to that distance - see progressUpsert.
  watchedDeltaMs?: number;
  /** Recorded time per local day in this save. Older callers can supply just watchedDeltaMs. */
  watchedByDay?: Array<{ date: string; watchedMs: number }>;
  completedAt?: number;
}

/** One episode's progress as the profile's statistics read it: no thumbnail, nothing to resume from. */
export interface StatsEpisode {
  sourceId: string;
  titleId: string;
  groupId?: string | null;
  episodeNumber: number;
  durationMs: number;
  watched: boolean;
  /** When this episode was last played - the only time of day there is for it. */
  updatedAt: number;
  translation: string | null;
}

/** A title the user rated (see ratings.list). */
export interface TitleRatingEntry {
  sourceId: string;
  animeId: string;
  rating: number;
  ratedAt: number;
}

export interface DailyActivity {
  date: string; // YYYY-MM-DD, local time
  watchedMs: number;
  completedCount: number;
}

// One achievement tier cleared - see achievements.ts's tiersClearedInRange for how `kind` (a tier
// id, e.g. "collector_10") maps back to an icon/title for display.
export interface XpEvent {
  id: number;
  kind: string;
  xp: number;
  createdAt: number;
}

// Mirrors the fields Android's DiscordRpcManager.DiscordPlaybackPresence puts on the Rich Presence
// card (title as `details`, dub as `state`, timeline via timestamps) - see discordRpc.ts for why
// the desktop transport (local IPC to the Discord client) can't carry a per-title cover image the
// way Android's gateway-based one does.
export interface DiscordPresence {
  animeTitle: string;
  translation: string | null;
  episodeNumber: number | null;
  positionMs: number;
  durationMs: number;
  isPlaying: boolean;
  posterUrl: string | null;
  /** Exactly what a "hibiki://watch/..." deep link needs to reopen this same episode/dub - see the
   * Rich Presence "Watch" button in discordRpc.ts and DeepLinkHandler on the receiving end. */
  sourceId: string;
  animeId: string;
  groupId: string;
  episodeId: string;
}

/** What a "hibiki://watch/<sourceId>/<animeId>/<groupId>/<episodeId>" deep link resolves to - see
 * main/deepLink.ts (parsing) and components/DeepLinkHandler.tsx (acting on it). */
/** What a link of the app's own opens: an episode, or only a title. */
export type DeepLinkTarget = DeepLinkWatchTarget | { sourceId: string; animeId: string };

export interface DeepLinkWatchTarget {
  sourceId: string;
  animeId: string;
  groupId: string;
  episodeId: string;
}

/** A GitHub release newer than the running build, with the file this platform takes - see core/updates.ts. */
export interface AppUpdate {
  /** Without the leading "v" of the tag. */
  version: string;
  releaseUrl: string;
  downloadUrl: string;
  fileName: string;
  sizeBytes: number;
  /** Lower-case hex SHA-256 of the file, from the release's manifest. */
  sha256: string;
  /** How this platform applies the file. "manual" - also for a kind the platform cannot apply
   * itself - means: open the release page, nothing is downloaded or quit. */
  kind: UpdateKind;
  notes: string;
  publishedAt: string | null;
}

/** What GitHub's release says about the running version - see releaseNotes in core/updates.ts. */
export interface ReleaseNotes {
  /** Without the leading "v" of the tag. */
  version: string;
  releaseUrl: string;
  /** GitHub markdown. */
  notes: string;
}

export interface UpdateDownloadProgress {
  receivedBytes: number;
  totalBytes: number;
}

/**
 * Everything installed, read in one go.
 *
 * One snapshot rather than two queries because these two halves together answer a single question
 * - "does this source have an update" - and asking for them separately let them drift: the
 * resolver half was read once at app start and never refreshed, so a source stayed marked as
 * updatable forever after its update had actually applied.
 */
export interface InstalledVersions {
  /** Source id -> installed version. */
  sources: Record<string, string>;
}

/** A title read back out of the on-disk cache, with when it was last written. */
export interface CachedAnimeEntry {
  title: AnimeTitle;
  cachedAt: number;
}

/** The provider/dub the user last chose, used to order resolution before playback starts. */
export interface PlayerLinkPreference {
  translation?: string | null;
  playerName?: string | null;
  /** Data saver is on (renderer lib/connectionQuality.ts): resolvers may trade extras for fewer
   * requests - Kodik skips its per-episode player page (and the skip timecodes on it). */
  dataSaver?: boolean;
  /** The links handed out before have expired: ask the source again, not its saved episode list. */
  fresh?: boolean;
  /** Only the list the source gives, at once: no embed is resolved into a stream. The player's menu is
   * filled from it while the full (resolving) call is still working. */
  listOnly?: boolean;
}

/** An episode-group list read from the on-disk cache, with when it was last refreshed. */
export interface CachedPlaybackGroupsEntry {
  groups: PlaybackGroup[];
  cachedAt: number;
}

/** One Electron process in a memory snapshot - see main/memoryDiagnostics.ts. */
export interface MemoryProcess {
  pid: number;
  /** Electron's own process type: Browser (main), Tab (a renderer), GPU, Utility, ... */
  type: string;
  /** The Chromium service name for utility processes ("Network Service", ...), when it has one. */
  name: string | null;
  /** What a renderer is showing. The app's own window and the hidden resolver windows differ here. */
  url: string | null;
  /** Working set in MB: resident memory, including pages shared with other processes. */
  workingSetMb: number;
}

export interface MemorySnapshot {
  time: number;
  processes: MemoryProcess[];
  /** Sum of the working sets. Shared pages are counted once per process, so it overstates a little. */
  totalMb: number;
  /** The main process's own JS heap, separate from its working set above. */
  mainHeapUsedMb: number;
  /** Windows the app created that are not the visible main one (hidden resolver/fetch windows). */
  rendererCount: number;
}

// --- Tracking (AniList, Shikimori, MyAnimeList) -----------------------------------------------------
// A tracker is a list site the library is mirrored to. Only tracking: a linked entry's names and
// numbers are shown as what the tracker says, never written over the source's own title data.

/** "mal" is MyAnimeList; its title id is the key the three services share. */
export type TrackerId = "anilist" | "shikimori" | "mal";

/** A list status on a tracker, in the app's own words (each tracker maps its own onto these). */
export type TrackerStatus = "watching" | "planned" | "completed" | "dropped" | "on_hold" | "rewatching";

export interface TrackerAccount {
  tracker: TrackerId;
  /** Whether this build can sign in at all (AniList needs a client id baked in at build time). */
  configured: boolean;
  user: { id: number; name: string; avatarUrl: string | null } | null;
  /** Epoch ms the sign-in runs out (AniList: a year), null when unknown. */
  expiresAt: number | null;
  /** A sign-in that ran out or was revoked: the account is still shown, and asks to sign in again. */
  needsSignIn: boolean;
  /** Why the last sign-in did not complete, until the next attempt. */
  signInError: string | null;
  /** Whether what is watched and filed here goes to the account on its own (on unless turned off). */
  sync: boolean;
}

/** One title on the tracker, as its search shows it - for picking a link by hand. */
export interface TrackerMedia {
  id: number;
  title: string;
  /** Other names, for telling candidates apart. */
  altTitle: string | null;
  year: number | null;
  /** The tracker's own format label (TV, MOVIE, OVA...). */
  format: string | null;
  episodes: number | null;
  coverUrl: string | null;
  url: string;
}

/** What a write to an entry on a tracker may change. An omitted field stays as it is there. */
export interface TrackerEntryChange {
  /** UI intent resolved against live progress inside the entry lock. */
  progressDelta?: number;
  expectedUserId?: number;
  expectedMediaId?: number;
  status?: TrackerStatus;
  progress?: number;
  /** A whole number 0-10; 0 clears the score. */
  score?: number;
}

/** A title with what the tracker knows of it beyond the search card. */
export interface TrackerMediaDetails extends TrackerMedia {
  finished?: boolean;
  /** The MyAnimeList id - the key the three services share - when the tracker knows it. */
  malId: number | null;
  /** Every name the tracker files it under. */
  names: string[];
  /** Synopsis as the tracker sends it (may hold HTML on AniList). */
  description: string | null;
}

/** One title on the signed-in account's list, as the tracker has it - never merged with another. */
export interface TrackerListEntry {
  tracker: TrackerId;
  /** The tracker's own id for the title. */
  mediaId: number;
  malId: number | null;
  title: string;
  altTitle: string | null;
  coverUrl: string | null;
  format: string | null;
  year: number | null;
  status: TrackerStatus | null;
  progress: number;
  episodes: number | null;
  /** 0-10, null when not rated. */
  score: number | null;
  /** In the account's favourites; AniList only (the others' APIs do not say). */
  favourite: boolean;
  /** Epoch ms of the last change to the entry, when the tracker says. */
  updatedAt: number | null;
  url: string;
}

/** Where a title of a source stands on a tracker. */
export interface TrackerLink {
  tracker: TrackerId;
  sourceId: string;
  animeId: string;
  /** "auto": matched by the app; "user": picked by hand. */
  linkedBy: "auto" | "user";
  media: TrackerMedia;
  /** The account's list entry for it; null when the title is on no list there. */
  entry: { status: TrackerStatus | null; progress: number; favourite: boolean; /** 0-10, null when not rated. */ score: number | null } | null;
}

/**
 * Where a tracker's entry is on a source: the title, when it was linked before or found for sure
 * (and is linked from then on); otherwise every name it goes by, for a search by hand.
 */
export type TrackerWatchTarget = { kind: "found"; animeId: string } | { kind: "search"; names: string[] };

/** What an import would do, before any of it is done. */
export interface TrackerImportPlan {
  /** For applyImport; good until another import is prepared. */
  id: number;
  /** Titles that would join the library. */
  added: string[];
  /** Titles in the library that would move to another category. */
  changed: Array<{ title: string; from: LibraryCategory; to: LibraryCategory }>;
  /** Already in the library, in the same category. */
  unchanged: number;
  unmatched: string[];
  failed: number;
}

/** How the app's own writes to a tracker are going, for the signed-in account. */
export interface TrackerPushStatus {
  /** Titles whose changes have not got through yet. */
  pending: number;
  nextAt: number | null;
  error: string | null;
  sending: boolean;
  lastSentAt: number | null;
  heldAccounts?: Array<{ userId: number; count: number }>;
}

export interface TrackerImportReport {
  added: number;
  updated: number;
  /** Tracker titles no title of the source could be confidently matched to. */
  unmatched: string[];
  failed: number;
}

export interface TrackerImportProgress {
  done: number;
  total: number;
}
