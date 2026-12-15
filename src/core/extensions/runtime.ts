// Orchestrator for Hibiki's scripted extensions (hibiki-sources/extensions/*.js). `list()` answers
// from the manifests read by the last reload() and stays synchronous; every call that actually runs a
// script (search/latest/getById/...) goes to the platform's extension host, which runs it off the
// UI thread - extension scripts call a *synchronous* fetch() (matching the Rhino runtime they were
// written for), which blocks whichever thread runs it. The script's host calls (fetch, challenge,
// browserFetch) come back to `bridge` below.
//
// The class is the facade the rest of the app calls. What is installed on disk is extensionStore.ts,
// turning player pages into streams linkResolver.ts, a title's snapshot snapshots.ts, and what a
// call's requests were answered with siteCheck.ts.
import type {
  AnimeTitle,
  PlaybackGroup,
  PlayerLink,
  PlayerLinkPreference,
  SearchFilterCatalog,
  SearchRequest,
  SourceAccount,
  SourceComment,
  SourceNotification,
  SourceWatch,
  EpisodeSubscription,
  CommentSort,
  SourceInfo,
  SourceLibraryEntry,
  SourceReview,
  TitleExtras,
} from "@shared/types";
import type { ExtensionMethod } from "./methods";
import type { BridgeHandler } from "../../platform/types";
import { getPlatform } from "../platform";
import { performNetFetch, performNetFetchAll } from "./netFetch";
import { challengeUrlInError } from "./cloudflare";
import { cloudflareCheckError, siteCheckError, splitNativePage, type SitePage } from "@shared/cloudflare";
import { logger } from "../logger";
import { BUILT_IN_SOURCES } from "@shared/builtInSources";
import { builtInImplementation, builtInOfVideoPackage } from "../builtin";
import { runBuiltIn } from "../builtin/run";
import { enabledByDefault, readBuiltInState, updateBuiltInState } from "../builtin/state";
import { dropVideoPackage, keepVideoPackage, type VideoPackageHost } from "../builtin/videoPackage";
import { resolveWithVideoPackage } from "../builtin/resolve";
import { ExtensionStorage } from "./extensionStorage";
import { withPlainStory, withTitleFacts } from "./titleFacts";
import { chronologicalGroups } from "./episodeOrder";
import { forgetSnapshot, type TitleSnapshot } from "./titleSnapshots";
import { ExtensionStore, type InstalledResolverRequirement, type LoadedExtension, type Manifest } from "./extensionStore";
import { isRetiredPlayerLink, isRetiredResolver, LinkResolver, type ResolverManifest } from "./linkResolver";
import { playbackGroupsThroughSnapshot, snapshotFor, throughSnapshot, type SnapshotHost, type SnapshotSession } from "./snapshots";
import { challengedUrls, pageOfBridgeAnswer } from "./siteCheck";

export { HostApiError, type InstalledResolverRequirement } from "./extensionStore";
export { isRetiredResolver } from "./linkResolver";

// Generous for poor mobile data: an extension call is a few requests in a row (see netFetch.ts's
// per-request limit), and running out here throws away everything they had already fetched.
const WORKER_TIMEOUT_MS = 60_000;
const FILTER_TYPES = ["select", "multi", "tristate", "text", "range"];

function replaceMap<K, V>(target: Map<K, V>, source: Map<K, V>): void {
  target.clear();
  for (const [key, value] of source) target.set(key, value);
}

const isEmptyResult = (result: unknown) => result === null || result === undefined || (Array.isArray(result) && result.length === 0);

/** Ids of the platform's native sources (ApkSourcesPort) - never a JS source's. */
export function isApkSource(sourceId: string): boolean {
  return sourceId.startsWith("apk:");
}

export class ExtensionRuntime {
  private readonly extensions = new Map<string, LoadedExtension>();
  /** The platform's own sources (APK sources on Android), as of the last reload. */
  private apkSources: Array<SourceInfo & { packageName: string }> = [];
  /** The sources that are part of the app and switched on (core/builtin). */
  private readonly builtIn = new Map<string, SourceInfo>();
  /** The APK packages the app installed for them: not sources of their own in any list. */
  private hiddenPackages = new Set<string>();
  private readonly resolvers = new Map<string, ResolverManifest>();
  private readonly inFlightReads = new Map<string, Promise<unknown>>();
  private readonly cancellations = new Map<string, () => void>();
  /** Each installed source's `<id>.origin` (the repository it came from), read at reload(). */
  private readonly origins = new Map<string, string>();

  // Beside the extensions rather than inside them (platform.paths.extensionStorage): uninstalling a
  // source should be able to take its stored token with it without the store having to survive a
  // directory being rewritten.
  private readonly storage = new ExtensionStorage(() => getPlatform().paths.extensionStorage);

  private readonly store: ExtensionStore;
  private readonly links = new LinkResolver(this.resolvers, {
    resolversDir: () => this.store.resolversDir,
    workerTimeoutMs: WORKER_TIMEOUT_MS,
    run: <T>(method: ExtensionMethod, resolverId: string, args: unknown[], options: { extensionsDir: string; timeoutMs: number }) =>
      this.run<T>(method, resolverId, args, options),
    attemptResolve: (resolver, link, attemptNo, of, deadline, dataSaver) => this.attemptResolve(resolver, link, attemptNo, of, deadline, dataSaver),
  });
  private readonly videoHost: VideoPackageHost = {
    apkSource: (packageName) => this.apkSources.find((source) => source.packageName === packageName) ?? null,
    reload: () => this.reload(),
  };
  private readonly snapshotHost: SnapshotHost = {
    run: <T>(method: ExtensionMethod, sourceId: string, args: unknown[], options: { snapshot: SnapshotSession }) =>
      this.run<T>(method, sourceId, args, options),
    getTitleCore: (sourceId, id) => this.getTitleCore(sourceId, id),
  };

  constructor(private readonly extensionsDir: string) {
    this.store = new ExtensionStore(extensionsDir, {
      extensions: this.extensions,
      origins: this.origins,
      resolvers: this.resolvers,
      apkSources: () => this.listedApkSources(),
      reload: () => this.reload(),
      forgetStorage: (sourceId) => this.forgetStorage(sourceId),
    });
  }

  /** Called when a source is removed - a token for a source that is no longer installed is only a
   * secret waiting to leak. */
  forgetStorage(sourceId: string): Promise<void> {
    return this.storage.clear(sourceId);
  }

  /**
   * The values behind a source's declared settings rows.
   *
   * Only declared keys, never the whole store: a source's session token lives in the same place,
   * and the settings screen has no business reading it - nor does anything else in the renderer.
   */
  async readSettings(sourceId: string): Promise<Record<string, string>> {
    // An APK source keeps its own preferences; the platform reads them out of it.
    if (isApkSource(sourceId)) return (await getPlatform().apkSources?.call(sourceId, "readSettings", [])) as Record<string, string>;
    const declared = new Set(this.settingKeysOf(sourceId));
    const stored = await this.storage.read(sourceId);
    return Object.fromEntries(Object.entries(stored).filter(([key]) => declared.has(key)));
  }

  async writeSetting(sourceId: string, key: string, value: string | null): Promise<void> {
    if (isApkSource(sourceId)) {
      await getPlatform().apkSources?.call(sourceId, "writeSetting", [key, value]);
      return;
    }
    if (!this.settingKeysOf(sourceId).includes(key)) {
      throw new Error(`Source "${sourceId}" declares no setting named "${key}"`);
    }
    await this.storage.apply(sourceId, { [key]: value });
  }

  /** ACCOUNT rows are excluded: they stand for the sign-in block, not for a value. */
  private settingKeysOf(sourceId: string): string[] {
    return (this.declaredBy(sourceId)?.settings ?? []).filter((setting) => setting.type !== "ACCOUNT").map((setting) => setting.key);
  }

  private declaredBy(sourceId: string): { settings?: SourceInfo["settings"]; capabilities?: string[] } | undefined {
    return this.builtIn.get(sourceId) ?? this.extensions.get(sourceId)?.manifest;
  }

  async reload(): Promise<void> {
    const { files } = getPlatform();
    // Read into fresh maps and swap them in at the end, so a list() or a call arriving while the
    // files are being read still sees the previous, complete set rather than a half-filled one.
    const extensions = new Map<string, LoadedExtension>();
    const origins = new Map<string, string>();
    for (const file of await files.list(this.extensionsDir)) {
      if (!file.endsWith(".manifest.json")) continue;
      const manifestPath = files.join(this.extensionsDir, file);
      const manifest = JSON.parse(await files.readText(manifestPath)) as Manifest;
      // The app's own takes the place of one installed from a repository, whose files stay as they were.
      if (builtInImplementation(manifest.id)) continue;
      const scriptPath = manifestPath.replace(/\.manifest\.json$/, ".js");
      if (!(await files.exists(scriptPath))) continue;
      extensions.set(manifest.id, { manifest });
      const originPath = this.store.originPath(manifest.id);
      if (await files.exists(originPath)) origins.set(manifest.id, (await files.readText(originPath)).trim());
    }

    await this.store.removeRetiredResolverFiles();
    const resolvers = new Map<string, ResolverManifest>();
    for (const file of await files.list(this.store.resolversDir)) {
      if (!file.endsWith(".manifest.json")) continue;
      const manifestPath = files.join(this.store.resolversDir, file);
      const manifest = JSON.parse(await files.readText(manifestPath)) as ResolverManifest;
      const scriptPath = manifestPath.replace(/\.manifest\.json$/, ".js");
      if (!(await files.exists(scriptPath))) continue;
      if (isRetiredResolver(manifest.id)) continue;
      resolvers.set(manifest.id, {
        id: manifest.id,
        version: manifest.version ?? "0.0.0",
        hosts: manifest.hosts ?? [],
        runtime: manifest.runtime,
        streamLifetimeMs: typeof manifest.streamLifetimeMs === "number" && manifest.streamLifetimeMs > 0 ? manifest.streamLifetimeMs : undefined,
      });
    }

    const builtIn = new Map<string, SourceInfo>();
    const hiddenPackages = new Set<string>();
    for (const info of BUILT_IN_SOURCES) {
      const state = await readBuiltInState(info.id);
      let enabled = state.enabled;
      if (enabled === undefined) {
        const wasInstalled = await files.exists(files.join(this.extensionsDir, `${info.id}.manifest.json`));
        enabled = enabledByDefault(info.lang, getPlatform().systemLanguage, wasInstalled);
        // Kept, so that changing the system's language later doesn't take the source away.
        if (enabled) await updateBuiltInState(info.id, { enabled });
      }
      if (!enabled) continue;
      builtIn.set(info.id, { ...info, version: getPlatform().app.version() });
      const videoPackage = builtInImplementation(info.id)?.videoPackage;
      if (state.ownsVideo && videoPackage) hiddenPackages.add(videoPackage);
    }

    // New source files/settings must not adopt a request that started against the previous loaded
    // extension. The old work may still finish for its original caller, but no new call shares it.
    const apkSources = await getPlatform().apkSources?.list().catch((error: unknown) => {
      logger.warn("ext", `APK sources unavailable: ${error instanceof Error ? error.message : String(error)}`);
      return [];
    }) ?? [];

    this.inFlightReads.clear();
    replaceMap(this.extensions, extensions);
    replaceMap(this.builtIn, builtIn);
    this.hiddenPackages = hiddenPackages;
    replaceMap(this.origins, origins);
    replaceMap(this.resolvers, resolvers);
    this.apkSources = apkSources;
  }

  list(): SourceInfo[] {
    return [...this.builtIn.values(), ...this.jsSources(), ...this.listedApkSources()];
  }

  private listedApkSources(): Array<SourceInfo & { packageName: string }> {
    return this.apkSources.filter((source) => !this.hiddenPackages.has(source.packageName));
  }

  /** Switches a source that is part of the app on or off. Its account and settings stay stored. */
  async setBuiltInEnabled(id: string, enabled: boolean): Promise<void> {
    const source = builtInImplementation(id);
    if (!source) throw new Error(`Unknown source: ${id}`);
    await updateBuiltInState(id, { enabled });
    if (!enabled) await dropVideoPackage(source, this.videoHost).catch((error: unknown) => logger.warn("sources", `${id}: video extension not removed: ${String(error)}`));
    await this.reload();
    if (enabled) void keepVideoPackage(source, this.videoHost);
  }

  /** In the background at startup: the extensions the built-in sources play their video through. */
  async keepVideoPackages(): Promise<void> {
    for (const id of this.builtIn.keys()) await keepVideoPackage(builtInImplementation(id)!, this.videoHost);
  }

  /** The person installed an extension themselves: from here on it is a source of theirs. */
  async claimPackage(packageName: string): Promise<void> {
    const source = builtInOfVideoPackage(packageName);
    if (source) await updateBuiltInState(source.id, { ownsVideo: false });
  }

  private jsSources(): SourceInfo[] {
    return [...this.extensions.values()].map(({ manifest }) => ({
      id: manifest.id,
      name: manifest.name,
      version: manifest.version,
      iconUrl: manifest.iconUrl ?? null,
      lang: manifest.lang ?? null,
      isNsfw: manifest.isNsfw === true,
      capabilities: (manifest.capabilities ?? []) as SourceInfo["capabilities"],
      runtime: "NODE",
      settings: manifest.settings ?? [],
      website: manifest.website ?? null,
    }));
  }

  // Answers one challenge()/browserFetch()/fetch() request from a running extension script (see
  // syncHostBridge.ts) - the real, GUI-capable work runs here, outside the worker, while the script
  // waits for the answer.
  private readonly bridge: BridgeHandler = (kind, payload) => {
    if (kind === "challenge") {
      return getPlatform().browser.challenge(
        payload.url as string,
        (payload.cookieNames as string[]) ?? [],
        Boolean(payload.forceRefresh),
      );
    } else if (kind === "netFetchAll") {
      return performNetFetchAll(
        (payload.requests as Array<{ url: string; options?: Record<string, unknown> }>) ?? [],
      );
    } else if (kind === "netFetch") {
      return performNetFetch(
        payload.url as string,
        (payload.options as { method?: string; headers?: Record<string, string>; body?: string } | undefined) ?? {},
      );
    }
    return getPlatform().browser.browserFetch(
      payload.pageUrl as string,
      payload.targetUrl as string,
      payload.options as { method?: string; headers?: Record<string, string>; body?: string } | undefined,
    );
  };

  /** Starts worker bundle parsing ahead of the renderer's first source queries - and, once the
   * manifests are read, the scripts of every installed source and resolver. */
  warmWorkers(): void {
    const { files } = getPlatform();
    getPlatform().extensionHost.warm([
      ...[...this.extensions.keys()].map((id) => files.join(this.extensionsDir, `${id}.js`)),
      ...[...this.resolvers.keys()].map((id) => files.join(this.store.resolversDir, `${id}.js`)),
    ]);
  }

  private run<T>(
    method: ExtensionMethod,
    sourceId: string,
    args: unknown[],
    options?: { extensionsDir?: string; requestId?: string; timeoutMs?: number; snapshot?: SnapshotSession },
  ): Promise<T> {
    if (isApkSource(sourceId)) return this.runApk<T>(method, sourceId, args);
    const extensionsDir = options?.extensionsDir ?? this.extensionsDir;
    const timeoutMs = options?.timeoutMs ?? WORKER_TIMEOUT_MS;
    const builtIn = !options?.extensionsDir && this.builtIn.has(sourceId) ? builtInImplementation(sourceId) : null;
    if (!options?.extensionsDir && !builtIn && !this.extensions.has(sourceId)) return Promise.reject(new Error(`Unknown source: ${sourceId}`));

    const startedAt = Date.now();

    // Every request this call makes is watched for Cloudflare's check. A call that then fails, or
    // comes back with nothing, did so because of it - the source only ever saw the check's HTML - so
    // it fails with an error that names the check (shared/cloudflare.ts), and the screen showing the
    // error offers to pass it. A call that got what it needed despite one blocked request (one of
    // several mirrors, say) is left alone.
    const challenged: string[] = [];
    // And the last page they answered with: a call that fails for another reason says what the site
    // returned, and offers it in a window (siteCheckError).
    let lastPage: SitePage | null = null;
    const forward: BridgeHandler = (kind, payload) =>
      this.bridge(kind, payload).then((result) => {
        challenged.push(...challengedUrls(kind, payload, result));
        lastPage = pageOfBridgeAnswer(kind, payload, result) ?? lastPage;
        return result;
      });
    const bridge = options?.snapshot ? throughSnapshot(forward, options.snapshot) : forward;
    const challengeError = () => (challenged.length > 0 ? cloudflareCheckError(sourceId, challenged[0]) : null);
    const pageError = (failure: Error) => (lastPage ? siteCheckError(failure.message, lastPage) : failure);

    // Registered before anything is awaited: a search the renderer supersedes a keystroke later
    // must be cancellable from the moment it exists. A cancel that lands before the worker is
    // started reaches the host as an already-aborted signal, which it refuses.
    const controller = new AbortController();
    const cancel = () => controller.abort();
    if (options?.requestId) this.cancellations.set(options.requestId, cancel);
    const clearCancellation = () => {
      if (options?.requestId && this.cancellations.get(options.requestId) === cancel) {
        this.cancellations.delete(options.requestId);
      }
    };

    // Read once per call, at dispatch: the script sees a consistent snapshot for its whole run,
    // and a call that writes has its writes applied when it comes back.
    return this.storage
      .read(sourceId)
      .then((storage) =>
        builtIn
          ? runBuiltIn(builtIn, method, args, storage, bridge, { timeoutMs, signal: controller.signal })
          : getPlatform().extensionHost.run({ extensionsDir, sourceId, method, args, storage }, bridge, { timeoutMs, signal: controller.signal }),
      )
      .then(
        async (message) => {
          clearCancellation();
          // Before resolve/reject either way: a call that stored a token and then failed still
          // stored the token.
          if (message.storageWrites) await this.storage.apply(sourceId, message.storageWrites);
          if (message.ok) {
            logger.debug("ext", `${sourceId}.${method}() ok in ${Date.now() - startedAt}ms`);
            const blocked = isEmptyResult(message.result) ? challengeError() : null;
            if (blocked) throw blocked;
            // A title's story reaches the page as plain text: the markup a site stores it with comes off here.
            if (method === "getById" && message.result) return withPlainStory(message.result as AnimeTitle) as T;
            if ((method === "search" || method === "latest") && Array.isArray(message.result)) return (message.result as AnimeTitle[]).map(withPlainStory) as T;
            return message.result as T;
          }
          logger.warn("ext", `${sourceId}.${method}() failed in ${Date.now() - startedAt}ms: ${message.error}`);
          throw challengeError() ?? pageError(new Error(message.error));
        },
        (error: unknown) => {
          clearCancellation();
          const failure = error instanceof Error ? error : new Error(String(error));
          if (failure.name === "AbortError") throw new Error(`Source "${sourceId}" cancelled calling ${method}()`);
          if (failure.name === "TimeoutError") {
            logger.error("ext", `${sourceId}.${method}() timed out after ${timeoutMs}ms`);
            throw new Error(`Source "${sourceId}" timed out calling ${method}()`);
          }
          logger.error("ext", `${sourceId}.${method}() crashed in ${Date.now() - startedAt}ms: ${failure.message}`);
          throw challengeError() ?? pageError(failure);
        },
      );
  }

  // An APK source answers the same call natively (see ApkSourcesPort): no worker, no storage
  // snapshot - the extension keeps its own preferences - and the deadline is the native side's.
  private async runApk<T>(method: ExtensionMethod, sourceId: string, args: unknown[]): Promise<T> {
    const port = getPlatform().apkSources;
    if (!port || !this.apkSources.some((source) => source.id === sourceId)) throw new Error(`Unknown source: ${sourceId}`);
    const startedAt = Date.now();
    try {
      const raw = await port.call(sourceId, method, args);
      logger.debug("ext", `${sourceId}.${method}() ok in ${Date.now() - startedAt}ms`);
      // Aniyomi extensions leave year, type, episode counts and the like as text in the name and
      // description; they are read back into the title's fields here (see titleFacts.ts).
      if (method === "getById") return withTitleFacts(raw as AnimeTitle) as T;
      if (method === "search" || method === "latest") return (raw as AnimeTitle[]).map(withTitleFacts) as T;
      return raw as T;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      logger.warn("ext", `${sourceId}.${method}() failed in ${Date.now() - startedAt}ms: ${message}`);
      // Aniyomi's interceptor tries the check in a hidden page first and gives up on one that needs a person.
      const challengeUrl = challengeUrlInError(message);
      if (challengeUrl) throw cloudflareCheckError(sourceId, challengeUrl);
      // Not a check we know: what the site last answered the source's requests with (native side) is
      // shown with the error and the site offered in a window, whatever the source blames.
      const { text, page } = splitNativePage(message);
      throw page ? siteCheckError(text, page) : new Error(text);
    }
  }

  cancelRequest(requestId: string): boolean {
    const cancel = this.cancellations.get(requestId);
    if (!cancel) return false;
    cancel();
    return true;
  }

  /** Tears the worker pool down - called on app quit, so idle threads don't hold the process open. */
  dispose(): void {
    getPlatform().extensionHost.dispose();
  }

  /**
   * Shares only an identical read that is currently running. This is deliberately not a result
   * cache: source data and signed URLs retain their existing freshness rules, while two screens
   * arriving in the same tick no longer spawn duplicate workers and duplicate network requests.
   */
  private shareRead<T>(method: string, sourceId: string, args: unknown[], read: () => Promise<T>): Promise<T> {
    const key = JSON.stringify([method, sourceId, ...args]);
    const existing = this.inFlightReads.get(key);
    if (existing) return existing as Promise<T>;

    const pending = read();
    this.inFlightReads.set(key, pending);
    const clear = () => {
      if (this.inFlightReads.get(key) === pending) this.inFlightReads.delete(key);
    };
    void pending.then(clear, clear);
    return pending;
  }

  search(sourceId: string, request: SearchRequest, requestId?: string): Promise<AnimeTitle[]> {
    // A renderer search carries a cancellation id, so it must own its worker rather than sharing
    // one whose other caller might still need it. Background/catalog reads remain coalesced.
    if (requestId) return this.run("search", sourceId, [request], { requestId });
    return this.shareRead("search", sourceId, [request], () => this.run("search", sourceId, [request]));
  }

  latest(sourceId: string, limit: number): Promise<AnimeTitle[]> {
    return this.shareRead("latest", sourceId, [limit], () => this.run("latest", sourceId, [limit]));
  }

  /**
   * Account and the things it unlocks.
   *
   * All of them are optional on the script side and gated by the source's declared capabilities -
   * see ExtensionMethod in execute.ts. Credentials pass straight through to the script and are
   * never written anywhere by the host; whatever the script needs to prove itself again later goes
   * in its own store instead.
   */
  login(sourceId: string, credentials: { login: string; password: string }): Promise<SourceAccount> {
    return this.run("login", sourceId, [credentials]);
  }

  /** The ACCOUNT row's own `webLoginUrl`/`webLoginSuccessCookie` - a real sign-in window instead
   * of a login+password pair (see BrowserPort.login for what that actually opens). */
  async loginWeb(sourceId: string): Promise<SourceAccount> {
    const row = (this.declaredBy(sourceId)?.settings ?? []).find((setting) => setting.type === "ACCOUNT");
    if (!row?.webLoginUrl || !row.webLoginSuccessCookie) {
      throw new Error(`Source "${sourceId}" does not declare a web login`);
    }
    const cookies = await getPlatform().browser.login(sourceId, row.webLoginUrl, row.webLoginSuccessCookie);
    return this.run("loginWeb", sourceId, [cookies]);
  }

  logout(sourceId: string): Promise<void> {
    return this.run("logout", sourceId, []);
  }

  getAccount(sourceId: string): Promise<SourceAccount | null> {
    return this.run("getAccount", sourceId, []);
  }

  listComments(sourceId: string, request: { animeId: string; parentId?: string | null; offset?: number; sort?: CommentSort }): Promise<SourceComment[]> {
    return this.run("listComments", sourceId, [request]);
  }

  postComment(sourceId: string, request: { animeId: string; text: string; parentId?: string | null }): Promise<SourceComment> {
    return this.run("postComment", sourceId, [request]);
  }

  /** 1 to like, -1 to dislike, 0 to take a vote back. */
  voteComment(sourceId: string, request: { commentId: string; vote: number }): Promise<boolean> {
    return this.run("voteComment", sourceId, [request]);
  }

  editComment(sourceId: string, request: { commentId: string; text: string }): Promise<boolean> {
    return this.run("editComment", sourceId, [request]);
  }

  deleteComment(sourceId: string, request: { commentId: string }): Promise<boolean> {
    return this.run("deleteComment", sourceId, [request]);
  }

  listNotifications(sourceId: string): Promise<SourceNotification[]> {
    return this.run("listNotifications", sourceId, []);
  }

  readNotifications(sourceId: string, request: { ids: string[] }): Promise<boolean> {
    return this.run("readNotifications", sourceId, [request]);
  }

  getSubscription(sourceId: string, request: { animeId: string }): Promise<EpisodeSubscription> {
    return this.run("getSubscription", sourceId, [request]);
  }

  setSubscription(sourceId: string, request: { animeId: string; groupId: string | null }): Promise<EpisodeSubscription> {
    return this.run("setSubscription", sourceId, [request]);
  }

  /** The account's watch history on its site, newest first. */
  listWatched(sourceId: string, request: { offset: number; limit: number }): Promise<SourceWatch[]> {
    return this.run("listWatched", sourceId, [request]);
  }

  listReviews(sourceId: string, request: { animeId: string; offset?: number }): Promise<SourceReview[]> {
    return this.run("listReviews", sourceId, [request]);
  }

  postReview(sourceId: string, request: { animeId: string; text: string; rating?: number | null }): Promise<SourceReview> {
    return this.run("postReview", sourceId, [request]);
  }

  /**
   * Whether this source both can sync a library and has been told to.
   *
   * Asked before every push, and cheap on purpose - it reads the manifest and the source's own
   * store, no script and no network. A source that declares nothing, or whose switch is off, must
   * cost nothing at all on a library change.
   */
  isLibrarySyncEnabled(sourceId: string): Promise<boolean> {
    return this.isSwitchOn(sourceId, "LIBRARY_SYNC");
  }

  /** Whether this source reports watching to its account. Asked on every progress save, so it
   * reads the manifest and the source's store and nothing else. */
  isActivitySyncEnabled(sourceId: string): Promise<boolean> {
    return this.isSwitchOn(sourceId, "ACTIVITY_SYNC");
  }

  /** Whether what was watched on the site is to be brought into the history here. */
  isHistorySyncEnabled(sourceId: string): Promise<boolean> {
    return this.isSwitchOn(sourceId, "HISTORY_SYNC");
  }

  /** A capability the source declares, plus the switch of the same type being on. */
  private async isSwitchOn(sourceId: string, kind: "LIBRARY_SYNC" | "ACTIVITY_SYNC" | "HISTORY_SYNC"): Promise<boolean> {
    const declared = this.declaredBy(sourceId);
    if (!(declared?.capabilities ?? []).includes(kind)) return false;
    const row = (declared?.settings ?? []).find((setting) => setting.type === kind);
    if (!row) return false;
    const stored = (await this.storage.read(sourceId))[row.key];
    return stored === undefined ? row.default === true : stored === "true";
  }

  /** Everything in the signed-in account's own lists - what the first-run reconciliation needs in
   * order to say "3 there, 50 here" rather than asking blind. */
  listLibrary(sourceId: string): Promise<SourceLibraryEntry[]> {
    return this.run("listLibrary", sourceId, []);
  }

  /**
   * Reports one episode's watching: the seconds actually played, not the position reached.
   *
   * Answers false when there was nothing new to report, which is the normal case between two
   * saves that happened while paused.
   */
  reportPlayback(
    sourceId: string,
    request: { videoId: string; positionSeconds: number; durationSeconds: number; watchedSeconds: number[] },
  ): Promise<boolean> {
    return this.run("reportPlayback", sourceId, [request]);
  }

  /** Marks the account online for today - what its day streak counts. */
  pingOnline(sourceId: string): Promise<boolean> {
    return this.run("pingOnline", sourceId, []);
  }

  /** Pushes one library row's status (and rating, when there is one) to the account. */
  syncLibraryEntry(
    sourceId: string,
    request: { animeId: string; category: string | null; rating?: number | null },
  ): Promise<void> {
    return this.run("syncLibraryEntry", sourceId, [request]);
  }

  getById(sourceId: string, id: string): Promise<AnimeTitle> {
    return this.shareRead("getById", sourceId, [id], () => this.run("getById", sourceId, [id]));
  }

  /**
   * The title without its extras, for what needs no more than the title: a page about to draw it,
   * the episode list's freshness check. A source that hands titles out in parts answers with just the
   * title and `extrasPending` set (getTitleExtras brings the rest); any other answers in full, as
   * getById does, and the title is not pending anything.
   */
  getTitleCore(sourceId: string, id: string): Promise<AnimeTitle> {
    return this.shareRead("getByIdCore", sourceId, [id], () => this.run("getById", sourceId, [id, "core"]));
  }

  /** What getTitleCore left out, from its own request; null for a source with nothing to add. */
  getTitleExtras(sourceId: string, id: string): Promise<TitleExtras | null> {
    if (isApkSource(sourceId)) return Promise.resolve(null);
    return this.shareRead("getTitleExtras", sourceId, [id], () => this.run<TitleExtras | null>("getTitleExtras", sourceId, [id]));
  }

  getPlaybackGroups(sourceId: string, titleId: string): Promise<PlaybackGroup[]> {
    return this.shareRead("getPlaybackGroups", sourceId, [titleId], async () => chronologicalGroups(await this.playbackGroupsThroughSnapshot(sourceId, titleId)));
  }

  private async playbackGroupsThroughSnapshot(sourceId: string, titleId: string): Promise<PlaybackGroup[]> {
    if (isApkSource(sourceId)) return this.run<PlaybackGroup[]>("getPlaybackGroups", sourceId, [titleId]);
    return playbackGroupsThroughSnapshot(this.snapshotHost, sourceId, titleId);
  }

  private snapshotFor(sourceId: string, titleId: string, purpose: "list" | "links"): Promise<TitleSnapshot | null> {
    return snapshotFor(this.snapshotHost, sourceId, titleId, purpose);
  }

  /**
   * What the source lists for an episode, less the retired players. The full call and the list-only one
   * (which the player menu is filled from while the first is still resolving a stream) run it at the
   * same time, and share one read of the source.
   */
  private sourceLinks(sourceId: string, titleId: string, groupId: string, episodeId: string, fresh: boolean): Promise<PlayerLink[]> {
    return this.shareRead("sourcePlayerLinks", sourceId, [titleId, groupId, episodeId, fresh], async () => {
      // Asked for fresh links (the old ones expired): the snapshot they came from is stale too.
      if (fresh) await forgetSnapshot(sourceId, titleId);
      const snapshot = isApkSource(sourceId) || fresh ? null : await this.snapshotFor(sourceId, titleId, "links");
      const sourceLinks = await this.run<PlayerLink[]>("getPlayerLinks", sourceId, [titleId, groupId, episodeId], snapshot ? { snapshot: { serve: snapshot.responses } } : undefined);
      const links = sourceLinks.filter((link) => !isRetiredPlayerLink(link));
      if (links.length !== sourceLinks.length) {
        logger.info("resolve", `removed ${sourceLinks.length - links.length} retired CVH/Sibnet link(s) before playback`);
      }
      return links;
    });
  }

  getPlayerLinks(sourceId: string, titleId: string, groupId: string, episodeId: string, preference?: PlayerLinkPreference): Promise<PlayerLink[]> {
    return this.shareRead("getPlayerLinks", sourceId, [titleId, groupId, episodeId, preference ?? null], async () => {
      const links = await this.sourceLinks(sourceId, titleId, groupId, episodeId, preference?.fresh === true);
      // The list alone, for a menu that should not wait for a stream to resolve.
      if (preference?.listOnly) return this.links.withoutUnplayableEmbeds(links);
      const preferredIndex = this.links.preferredLinkIndex(links, preference);
      // A source-provided direct link needs no resolver at all. Let the renderer adopt the saved
      // choice from the returned list instead of resolving an unrelated EMBED first.
      if (preferredIndex >= 0 && links[preferredIndex].type !== "EMBED") return links;
      return this.links.withoutUnplayableEmbeds(await this.resolveEmbedLinks(links, preferredIndex, preference?.dataSaver === true));
    });
  }

  /**
   * Whether an episode has a link the app can play, without resolving anything: the source's own
   * list (from the title's snapshot when it holds), less the retired players and the embeds no
   * resolver claims. For new-episode notices - an episode that exists only on a player the app
   * cannot play is not news.
   */
  async hasPlayableLink(sourceId: string, titleId: string, groupId: string, episodeId: string): Promise<boolean> {
    const snapshot = isApkSource(sourceId) ? null : await this.snapshotFor(sourceId, titleId, "links");
    const links = await this.run<PlayerLink[]>("getPlayerLinks", sourceId, [titleId, groupId, episodeId], snapshot ? { snapshot: { serve: snapshot.responses } } : undefined);
    return this.links.withoutUnplayableEmbeds(links.filter((link) => !isRetiredPlayerLink(link))).length > 0;
  }

  async resolvePlayerLink(link: PlayerLink, options?: { dataSaver?: boolean }): Promise<PlayerLink[]> {
    if (isRetiredPlayerLink(link)) return [];
    return this.links.withoutUnplayableEmbeds(await this.resolveEmbedLinks([link], -1, options?.dataSaver === true));
  }

  private resolveEmbedLinks(links: PlayerLink[], preferredIndex = -1, dataSaver = false): Promise<PlayerLink[]> {
    return this.links.resolveEmbedLinks(links, preferredIndex, dataSaver);
  }

  private attemptResolve(resolver: ResolverManifest, link: PlayerLink, attemptNo: number, of: number, deadline: number, dataSaver = false): Promise<PlayerLink[]> {
    if (link.resolver) return resolveWithVideoPackage(link, this.videoHost, (apkSourceId, hoster) => this.runApk<PlayerLink[]>("getHosterLinks", apkSourceId, [hoster]), deadline);
    return this.links.attemptResolve(resolver, link, attemptNo, of, deadline, dataSaver);
  }

  /** What the source offers to search by: its own sort orders and filters, as it describes them. */
  async getFilterCatalog(sourceId: string): Promise<SearchFilterCatalog> {
    const settings = await this.run<Partial<SearchFilterCatalog>>("getSettings", sourceId, []);
    return {
      sortOptions: (settings.sortOptions ?? []).filter((o) => o && typeof o.id === "string" && o.id && typeof o.title === "string"),
      filters: (settings.filters ?? []).filter((f) => f && f.id && f.title && FILTER_TYPES.includes(f.type)),
    };
  }

  installedVersions(): Map<string, string> {
    return this.store.installedVersions();
  }

  apkPackageOf(sourceId: string): string | null {
    return this.store.apkPackageOf(sourceId);
  }

  installedResolverVersions(): Record<string, string> {
    return this.store.installedResolverVersions();
  }

  installedResolverRequirements(): InstalledResolverRequirement[] {
    return this.store.installedResolverRequirements();
  }

  originOf(id: string): string | null {
    return this.store.originOf(id);
  }

  install(id: string, manifestJson: string, jsPayload: string, originUrl: string): Promise<void> {
    return this.store.install(id, manifestJson, jsPayload, originUrl);
  }

  installResolver(id: string, manifestJson: string, jsPayload: string): Promise<void> {
    return this.store.installResolver(id, manifestJson, jsPayload);
  }

  uninstall(id: string): Promise<void> {
    return this.store.uninstall(id);
  }
}
