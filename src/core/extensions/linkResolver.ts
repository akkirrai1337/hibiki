// Turning a source's EMBED links (third-party player pages) into streams with its video package's
// players, and which player and which link to try first.
import type { PlayerLink, PlayerLinkPreference } from "@shared/types";
import { getPlatform } from "../platform";
import { logger } from "../logger";

// Room for one slow player on bad data and a fallback.
const RESOLVE_TOTAL_TIMEOUT_MS = 90_000;

/** Who resolves a link: one player of a source's video package (see core/builtin/videoPackage.ts). */
export interface ResolverManifest {
  id: string;
}

interface ResolverHealth {
  consecutiveFailures: number;
  lastFailureAt: number;
}

// A resolver that failed once - a dropped connection, an ISP hiccup at app start - must not stay
// demoted for the whole session waiting for a success it is never ordered first enough to get.
// Failures older than this stop counting against it.
const RESOLVER_FAILURE_DECAY_MS = 10 * 60_000;

// These players only expose their own iframe UI in practice. CVH and Sibnet both intermittently
// report "video unavailable" there, which leaves the application without its player controls.
const RETIRED_PLAYER_NAMES = new Set(["cvh", "sibnet"]);
const RETIRED_PLAYER_HOSTS = ["yummyani.me", "sibnet.ru"];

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
  /** One attempt at turning `link` into streams; [] when nothing playable came of it. */
  attemptResolve(link: PlayerLink, deadline: number): Promise<PlayerLink[]>;
}

export class LinkResolver {
  private readonly resolverHealth = new Map<string, ResolverHealth>();

  constructor(private readonly host: LinkResolverHost) {}

  // The app plays only in its own player: a third-party page is never shown in an iframe. An EMBED
  // link no installed resolver claims can never become a stream, so it is not an option at all
  // rather than a link that leads to a page. One a resolver does claim stays - it is resolved when
  // picked, and reported as failed if it can't be.
  withoutUnplayableEmbeds(links: PlayerLink[]): PlayerLink[] {
    return links.filter((link) => link.type !== "EMBED" || this.resolverOf(link) !== null);
  }

  private resolverOf(link: PlayerLink): ResolverManifest | null {
    // Each player of a source's video package keeps a health of its own.
    if (link.resolver) return getPlatform().apkSources ? { id: `${link.resolver.sourceId}/${link.resolver.player}` } : null;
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
  async resolveEmbedLinks(links: PlayerLink[], preferredIndex = -1): Promise<PlayerLink[]> {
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
        const resolved = await this.host.attemptResolve(candidate.link, deadline);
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
}
