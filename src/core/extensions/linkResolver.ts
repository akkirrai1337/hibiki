// Turning a source's EMBED links (third-party player pages) into streams with the installed player
// resolvers, and which resolver and which link to try first.
import type { PlayerLink, PlayerLinkPreference, PlayerLinkType } from "@shared/types";
import { getPlatform } from "../platform";
import { logger } from "../logger";
import type { ExtensionMethod } from "./methods";

// Room for one slow resolver attempt on bad data (a hidden browser gets up to 45s) and a fallback.
const RESOLVE_TOTAL_TIMEOUT_MS = 90_000;

function playerUrlLabel(raw: string): string {
  try {
    const url = new URL(raw);
    const tail = url.pathname.split("/").filter(Boolean).slice(-2).map((part) =>
      part.length > 24 ? `${part.slice(0, 8)}…` : part,
    ).join("/");
    return `${url.host}/${tail || "…"}${url.search ? "?…" : ""}`;
  } catch {
    return "<invalid-url>";
  }
}

const RESOLVER_STREAM_TYPE_TO_PLAYER_LINK_TYPE: Record<string, PlayerLinkType | undefined> = {
  HLS: "DIRECT_HLS",
  MP4: "DIRECT_MP4",
  DASH: "DIRECT_DASH",
};

// Player resolvers (extensions/extractors/*.js in hibiki-sources) are installed alongside a
// source via its manifest's resolverDependencies (see marketplace.ts), not by the user directly -
// they're not sources themselves (no search/catalog capability) and Android hides them from its
// source picker for the same reason, so they live in their own subdirectory rather than
// extensionsDir, which keeps them out of list() for free instead of needing a type-based filter.
export interface ResolverManifest {
  id: string;
  version: string;
  hosts: string[];
  // Most resolvers are plain HTTP (Provider.resolve(linkJson), runs on this app's existing
  // sandboxed-worker infra - see execute.ts). A "BROWSER" runtime resolver instead exposes
  // Provider.browserScript(linkJson), which runs inside a real browser engine (see
  // BrowserPort.resolve) via runBrowserResolver() below.
  runtime?: "NODE" | "BROWSER";
  // How long the streams this resolver hands out keep working (their CDN tokens), in ms - each
  // provider knows its own, the app does not. Carried onto every stream it resolves (tokenLifetimeMs).
  streamLifetimeMs?: number;
}

interface ResolverHealth {
  consecutiveFailures: number;
  lastFailureAt: number;
}

// A resolver that failed once - a dropped connection, an ISP hiccup at app start - must not stay
// demoted for the whole session waiting for a success it is never ordered first enough to get.
// Failures older than this stop counting against it.
const RESOLVER_FAILURE_DECAY_MS = 10 * 60_000;

// These hosts only expose their own iframe UI in practice. CVH and Sibnet both intermittently
// report "video unavailable" there, which leaves the application without its player controls and
// gives the viewer no reliable way to switch away. Keep the retirement centralized so old local
// resolver files and a source update declaring either dependency cannot re-enable them.
export const RETIRED_RESOLVER_IDS = new Set(["cvh", "sibnet"]);
const RETIRED_PLAYER_NAMES = new Set(["cvh", "sibnet"]);
const RETIRED_PLAYER_HOSTS = ["yummyani.me", "sibnet.ru"];

export function isRetiredResolver(id: string): boolean {
  return RETIRED_RESOLVER_IDS.has(id.toLowerCase());
}

interface BrowserResolverPayload {
  script: string;
  /** Optional page to host the embed frame under, supplied by the resolver when required. */
  parentUrl?: string;
  /** Hosts the embed's page may not reach (its ads, trackers): requests to them, or any of their
   * subdomains, are answered empty in the hidden browser. The resolver's own list, since only it
   * knows what its player can do without. */
  blockHosts?: string[];
}

const BROWSER_RESOLVER_PAYLOAD_PREFIX = "hibiki-browser-resolver:v1:";

function parseBrowserResolverPayload(value: string): BrowserResolverPayload {
  if (!value.startsWith(BROWSER_RESOLVER_PAYLOAD_PREFIX)) return { script: value };
  try {
    const parsed = JSON.parse(value.slice(BROWSER_RESOLVER_PAYLOAD_PREFIX.length)) as Partial<BrowserResolverPayload>;
    if (typeof parsed.script !== "string" || !parsed.script) throw new Error("missing script");
    return {
      script: parsed.script,
      ...(typeof parsed.parentUrl === "string" ? { parentUrl: parsed.parentUrl } : {}),
      ...(Array.isArray(parsed.blockHosts)
        ? { blockHosts: parsed.blockHosts.filter((host): host is string => typeof host === "string" && host.length > 0).map((host) => host.toLowerCase()) }
        : {}),
    };
  } catch (error) {
    throw new Error(`Invalid browser resolver payload: ${String(error)}`);
  }
}

export function isRetiredPlayerLink(link: PlayerLink): boolean {
  // A built-in source's links are opened by its extension, which plays these players as streams.
  if (link.resolver) return false;
  if (link.playerName && RETIRED_PLAYER_NAMES.has(link.playerName.trim().toLowerCase())) return true;
  try {
    const host = new URL(link.url).hostname.toLowerCase();
    return RETIRED_PLAYER_HOSTS.some((retiredHost) => host === retiredHost || host.endsWith(`.${retiredHost}`));
  } catch {
    return false;
  }
}

/** What resolving needs from the runtime. */
export interface LinkResolverHost {
  resolversDir(): string;
  readonly workerTimeoutMs: number;
  run<T>(method: ExtensionMethod, resolverId: string, args: unknown[], options: { extensionsDir: string; timeoutMs: number }): Promise<T>;
  /** Each attempt goes back through the runtime, which hands it to attemptResolve below. */
  attemptResolve(resolver: ResolverManifest, link: PlayerLink, attemptNo: number, of: number, deadline: number, dataSaver: boolean): Promise<PlayerLink[]>;
}

export class LinkResolver {
  private readonly resolverHealth = new Map<string, ResolverHealth>();

  constructor(
    private readonly resolvers: ReadonlyMap<string, ResolverManifest>,
    private readonly host: LinkResolverHost,
  ) {}

  // The app plays only in its own player: a third-party page is never shown in an iframe. An EMBED
  // link no installed resolver claims can never become a stream, so it is not an option at all
  // rather than a link that leads to a page. One a resolver does claim stays - it is resolved when
  // picked, and reported as failed if it can't be.
  withoutUnplayableEmbeds(links: PlayerLink[]): PlayerLink[] {
    return links.filter((link) => link.type !== "EMBED" || this.resolverOf(link) !== null);
  }

  private resolverOf(link: PlayerLink): ResolverManifest | null {
    // Each player of a built-in source keeps a health of its own, as separate resolvers do.
    if (link.resolver) return getPlatform().apkSources ? { id: `${link.resolver.sourceId}/${link.resolver.player}`, version: "", hosts: [] } : null;
    return this.findResolverForUrl(link.url);
  }

  private findResolverForUrl(url: string): ResolverManifest | null {
    let host: string;
    try {
      host = new URL(url).hostname.toLowerCase();
    } catch {
      return null;
    }
    for (const manifest of this.resolvers.values()) {
      if (manifest.hosts.some((h) => host === h || host.endsWith(`.${h}`))) return manifest;
    }
    return null;
  }

  preferredLinkIndex(links: PlayerLink[], preference?: PlayerLinkPreference): number {
    if (!preference?.translation && !preference?.playerName) return -1;
    // A persisted pick can outlive the player it names. Treat a retired player as no preference
    // at all rather than letting a translation-only partial match jump to a different mirror.
    if (preference.playerName && RETIRED_PLAYER_NAMES.has(preference.playerName.trim().toLowerCase()) && !links.some((link) => link.playerName === preference.playerName)) return -1;
    let bestIndex = -1;
    let bestScore = 0;
    for (let i = 0; i < links.length; i++) {
      const score =
        (preference.translation && links[i].translation === preference.translation ? 1 : 0) +
        (preference.playerName && links[i].playerName === preference.playerName ? 1 : 0);
      if (score > bestScore) {
        bestIndex = i;
        bestScore = score;
      }
    }
    return bestIndex;
  }

  private noteResolverResult(resolverId: string, succeeded: boolean): void {
    if (succeeded) {
      this.resolverHealth.delete(resolverId);
      return;
    }
    const previous = this.recentFailures(resolverId);
    this.resolverHealth.set(resolverId, { consecutiveFailures: previous + 1, lastFailureAt: Date.now() });
  }

  private recentFailures(resolverId: string): number {
    const health = this.resolverHealth.get(resolverId);
    if (!health) return 0;
    if (Date.now() - health.lastFailureAt >= RESOLVER_FAILURE_DECAY_MS) {
      this.resolverHealth.delete(resolverId);
      return 0;
    }
    return health.consecutiveFailures;
  }

  // BROWSER-runtime resolvers (extractors/alloha.js and similar) expose Provider.browserScript()
  // instead of Provider.resolve() - the script text itself is plain, portable JS (fetched cheaply
  // via the same sandboxed worker as every other extension call), but *running* it has to happen
  // inside a real page in a real browser context, which is Electron-main-only territory (see
  // BrowserPort.resolve, same reasoning as challenge()/browserFetch() elsewhere in this app).
  private async runBrowserResolver(resolverId: string, link: PlayerLink, deadline: number): Promise<Array<PlayerLink & { type: string }>> {
    const resolveStartedAt = Date.now();
    logger.info("resolve", `${resolverId} browser resolver: loading extractor script`);
    const result = await this.host.run<string>("browserScript", resolverId, [JSON.stringify(link)], {
      extensionsDir: this.host.resolversDir(),
      timeoutMs: Math.max(1, Math.min(this.host.workerTimeoutMs, deadline - Date.now())),
    });
    const { script, parentUrl, blockHosts } = parseBrowserResolverPayload(result);
    logger.info("resolve", `${resolverId} extractor script ready in ${Date.now() - resolveStartedAt}ms (${script.length} chars); starting hidden-browser resolve`);
    const browserStartedAt = Date.now();
    const streams = await getPlatform().browser.resolve(link, script, Math.max(1, deadline - Date.now()), parentUrl, blockHosts);
    logger.info("resolve", `${resolverId} hidden-browser resolve finished in ${Date.now() - browserStartedAt}ms: ${streams.length} stream(s)`);
    return streams as unknown as Array<PlayerLink & { type: string }>;
  }

  // Mirrors Android's PlaybackResolver: an EMBED link is a third-party player *page*, not a media
  // file, so try the resolvers installed for it (see resolverDependencies in marketplace.ts) to
  // turn it into a real DIRECT_HLS/DIRECT_MP4 stream before the UI ever falls back to showing that
  // page in an iframe. The first resolver to return something playable wins.
  //
  // A source can return a dozen+ EMBED mirrors for one episode (YummyAnime does), most of them
  // pointing at the same handful of providers. The plan below caps the work two ways:
  // MAX_ATTEMPTS caps the total, and MAX_ATTEMPTS_PER_RESOLVER caps how much of it any single
  // provider may consume. A per-resolver allowance of 1 was the bug behind "Kodik sometimes just
  // doesn't load" - a *mirror* failing is not the same as a *provider* failing, and one retry on a
  // *different* mirror costs nothing on the normal path.
  //
  // Attempts run one after another: the next starts only when the previous has failed (see the
  // loop below for why they no longer overlap). A failure that comes quickly moves on quickly; a
  // provider failing repeatedly drops behind the healthy ones (recentFailures) on later episodes.
  async resolveEmbedLinks(links: PlayerLink[], preferredIndex = -1, dataSaver = false): Promise<PlayerLink[]> {
    const MAX_ATTEMPTS = 5;
    const MAX_ATTEMPTS_PER_RESOLVER = 2;
    const startedAt = Date.now();
    const deadline = startedAt + RESOLVE_TOTAL_TIMEOUT_MS;

    const orderedIndexes = links.map((_link, index) => index);
    if (preferredIndex >= 0) {
      orderedIndexes.splice(preferredIndex, 1);
      orderedIndexes.unshift(preferredIndex);
    }
    // Preserve the source's declared ordering while all providers are healthy. Once one starts
    // failing, put untouched/working resolvers ahead of it on subsequent episodes instead of
    // repeatedly paying its timeout first. The failed resolver remains in the list as fallback.
    const failuresByIndex = links.map((link) => {
      const resolver = link.type === "EMBED" ? this.resolverOf(link) : null;
      return resolver ? this.recentFailures(resolver.id) : 0;
    });
    orderedIndexes.sort((a, b) => {
      if (a === preferredIndex) return -1;
      if (b === preferredIndex) return 1;
      return failuresByIndex[a] - failuresByIndex[b] || a - b;
    });

    interface Candidate { index: number; link: PlayerLink; resolver: ResolverManifest }
    const plan: Candidate[] = [];
    const plannedByResolver = new Map<string, number>();
    for (const index of orderedIndexes) {
      if (plan.length >= MAX_ATTEMPTS) break;
      const link = links[index];
      if (link.type !== "EMBED") continue;
      const resolver = this.resolverOf(link);
      if (!resolver) continue;
      const used = plannedByResolver.get(resolver.id) ?? 0;
      if (used >= MAX_ATTEMPTS_PER_RESOLVER) continue;
      plannedByResolver.set(resolver.id, used + 1);
      plan.push({ index, link, resolver });
    }
    if (plan.length === 0) return links;

    const total = plan.length;
    let launched = 0;

    // Strictly one at a time, in the planned order: the next candidate starts only once the one
    // before it has failed. Starting a second resolver beside a slow first one bought speed with
    // traffic - on mobile data Alloha's hidden browser (a whole player page, its scripts and its
    // playlist) downloaded for a link nobody picked, splitting the connection with the stream that
    // was about to play. Every other player is resolved when the user switches to it, or when the
    // player falls back after a failure.
    for (const candidate of plan) {
      if (Date.now() >= deadline) break;
      launched += 1;
      try {
        const resolved = await this.host.attemptResolve(candidate.resolver, candidate.link, launched, total, deadline, dataSaver);
        if (resolved.length > 0) {
          this.noteResolverResult(candidate.resolver.id, true);
          logger.info("resolve", `${candidate.resolver.id} resolved ${resolved.length} stream(s) [${resolved.map((r) => r.quality ?? "?").join(", ")}] (${Date.now() - startedAt}ms total, ${launched}/${total} attempts started)`);
          return [...resolved, ...links.slice(0, candidate.index), ...links.slice(candidate.index + 1)];
        }
        this.noteResolverResult(candidate.resolver.id, false);
        logger.warn("resolve", `${candidate.resolver.id} returned nothing playable`);
      } catch (error) {
        this.noteResolverResult(candidate.resolver.id, false);
        logger.warn("resolve", `${candidate.resolver.id} failed on ${candidate.link.url}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    logger.warn("resolve", `no resolver produced a playable stream after ${launched} attempt(s) in ${Date.now() - startedAt}ms - falling back to the raw embed list`);
    return links;
  }

  /** One resolver run for one link, with the resolver's stream vocabulary mapped onto this app's
   * PlayerLink. Resolves to [] when the resolver found nothing playable. */
  async attemptResolve(resolver: ResolverManifest, link: PlayerLink, attemptNo: number, of: number, deadline: number, dataSaver = false): Promise<PlayerLink[]> {
    logger.info("resolve", `attempt ${attemptNo}/${of} via ${resolver.id} (${resolver.runtime ?? "NODE"}) for ${link.playerName ?? "?"}/${link.translation ?? "?"} ${playerUrlLabel(link.url)}`);
    const raw =
      resolver.runtime === "BROWSER"
        ? await this.runBrowserResolver(resolver.id, link, deadline)
        // `dataSaver` rides along on the link a resolver reads; one that knows no lighter way ignores it.
        : await this.host.run<Array<PlayerLink & { type: string }>>("resolve", resolver.id, [JSON.stringify(dataSaver ? { ...link, dataSaver: true } : link)], {
            extensionsDir: this.host.resolversDir(),
            timeoutMs: Math.max(1, Math.min(this.host.workerTimeoutMs, deadline - Date.now())),
          });
    // Resolvers speak the same VideoStream.type vocabulary as their compiled-in Kotlin originals
    // (HLS/MP4/DASH - see extractors/kodik.js's streamTypeFor), not this app's own PlayerLinkType -
    // mapped to the DIRECT_* counterpart the player actually understands.
    //
    // A resolver only ever returns stream-technical info (url/quality/type) - it has no way to know
    // which dub studio or embed provider the EMBED link it resolved even came from, so without this
    // the in-player "Озвучка"/"Плеер" picker shows a blank selection for whatever resolved link ends
    // up auto-selected. Carrying it over from the original link (only where the resolver itself
    // didn't already supply one) keeps the picker's selection in sync with reality.
    //
    // Same story for `segments` (opening/ending skip windows): only kodik.js parses its own from the
    // embed page - every other extractor just hardcodes `segments: []`, which would otherwise
    // silently break "auto-skip opening/ending" for any episode that resolves through one of those.
    //
    // And `videoId`: the source's own id for the episode, which reporting watch time to an account
    // is addressed by. A resolver has no idea what it is, so dropping it here left every resolved
    // stream - which is most of them - unable to report anything.
    return raw
      .map((candidate): Omit<PlayerLink, "type"> & { type: PlayerLinkType | undefined } => ({
        ...candidate,
        type: RESOLVER_STREAM_TYPE_TO_PLAYER_LINK_TYPE[candidate.type],
        translation: candidate.translation ?? link.translation,
        playerName: candidate.playerName ?? link.playerName,
        segments: candidate.segments && candidate.segments.length > 0 ? candidate.segments : link.segments,
        videoId: candidate.videoId ?? link.videoId,
        subtitles: candidate.subtitles && candidate.subtitles.length > 0 ? candidate.subtitles : link.subtitles,
        tokenLifetimeMs: candidate.tokenLifetimeMs ?? resolver.streamLifetimeMs ?? null,
      }))
      .filter((candidate): candidate is PlayerLink => candidate.type !== undefined);
  }
}
