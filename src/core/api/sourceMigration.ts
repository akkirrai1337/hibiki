// Moving what the library knows of titles from the old JS sources onto APK ones (or a built-in
// source): the entry and its category, episode progress, the rating, tracker links, the new-episode
// bell and downloaded episodes. The app no longer runs JS sources; this carries a person's data over
// from them - by what the library remembers of each title, since the old source itself cannot be asked.
//
// The person drives it (components/SourceMigrationPrompt.tsx): a source to move to is suggested for
// each old one, every title is looked for there (the import's matching, tracking/matching.ts), and
// nothing is written until they confirm the list. Episodes are paired by number; a title that found
// no counterpart stays where it was.
import { and, eq } from "drizzle-orm";
import { builtInAsExtension } from "@shared/builtInSources";
import type { AnimeTitle, LegacySource, LibraryCategory, MarketplaceExtension, MigrationFind, MigrationPair, MigrationReport, MigrationTarget, MigrationTitle, PlaybackGroup, SourceInfo } from "@shared/types";
import { cachedAnime, cachedPlaybackGroups, downloadedEpisodes, episodeWatch, library, titleRatings, trackerLinks, watchProgress } from "../db/schema";
import { isApkSource, type ExtensionRuntime } from "../extensions/runtime";
import { cacheAnime, parseCachedTitle } from "../offlineCache";
import { logger } from "../logger";
import { getPlatform } from "../platform";
import { requestSync } from "../sync/client";
import { allNamesOf, pickConfident, scoreMatch, searchQueriesFor, withoutSourceTag, type Comparable } from "../tracking/matching";
import { createRepositoriesApi } from "./repositories";
import { fetchScriptRepositoryIndex } from "../marketplace";

const getDb = () => getPlatform().db.get();

/** Neither an APK source nor one that is part of the app: a JS source's id. */
export function isLegacySource(sourceId: string): boolean {
  return !isApkSource(sourceId) && !builtInAsExtension(sourceId);
}

/** How many of a search's results are offered to pick from when none is a confident match. */
const CANDIDATES = 6;
/** Results without a year whose name is close enough are opened for it (as the import does). */
const DETAIL_LOOKUPS = 2;
/** Picked in advance, to be checked: the very same name, no year or type against it, nothing as close.
 * Many APK sources never say a title's year, so the import's bar (a year agreeing) is out of reach. */
const PROBABLE_MATCH = 0.7;

/** Every old source the data here refers to, the number of titles on each. */
async function legacyTitleIds(): Promise<Map<string, Set<string>>> {
  const db = getDb();
  const bySource = new Map<string, Set<string>>();
  const add = (sourceId: string, animeId: string) => {
    if (!isLegacySource(sourceId)) return;
    let ids = bySource.get(sourceId);
    if (!ids) bySource.set(sourceId, (ids = new Set()));
    ids.add(animeId);
  };
  for (const row of await db.select({ s: library.sourceId, a: library.animeId }).from(library).all()) add(row.s, row.a);
  for (const row of await db.selectDistinct({ s: watchProgress.sourceId, a: watchProgress.titleId }).from(watchProgress).all()) add(row.s, row.a);
  for (const row of await db.select({ s: titleRatings.sourceId, a: titleRatings.animeId }).from(titleRatings).all()) add(row.s, row.a);
  for (const row of await db.selectDistinct({ s: downloadedEpisodes.sourceId, a: downloadedEpisodes.animeId }).from(downloadedEpisodes).all()) add(row.s, row.a);
  return bySource;
}

/** A name stripped to what tells two builds of one site apart: "AnimeGO.studio" and "Animego" are one. */
function siteKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/\.(studio|org|net|com|ru|tv|me|io|online|club|cc|to|su|pro|life|best)\b/g, "")
    .replace(/\b(mirror|apk|js)\b/g, "")
    .replace(/[^a-z0-9а-яё]/g, "");
}

function hostOf(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return null;
  }
}

/** How likely `target` is the same site as the old source (1 = surely). */
function sameSiteScore(old: { name: string; website: string | null }, target: { name: string; website?: string | null }): number {
  const host = hostOf(old.website);
  if (host && host === hostOf(target.website)) return 1;
  const a = siteKey(old.name);
  const b = siteKey(target.name);
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.startsWith(b) || b.startsWith(a)) return 0.85;
  return 0;
}

function toTarget(source: SourceInfo | MarketplaceExtension, installed: boolean, repositoryUrl?: string): MigrationTarget {
  return {
    id: source.id,
    name: source.name,
    iconUrl: source.iconUrl ?? null,
    lang: source.lang ?? null,
    installed,
    ...(installed ? {} : { extension: source as MarketplaceExtension, repositoryUrl }),
  };
}

export function createSourceMigrationApi(runtime: ExtensionRuntime) {
  /** The old source's name and site: from hibiki-sources' listing (where the JS sources came from), else its id. */
  function describe(id: string, listings: MarketplaceExtension[]): { name: string; iconUrl: string | null; lang: string | null; website: string | null } {
    const listed = listings.find((extension) => extension.id === id);
    if (listed) return { name: listed.name, iconUrl: listed.iconUrl ?? null, lang: listed.lang || null, website: listed.website ?? null };
    return { name: id, iconUrl: null, lang: null, website: null };
  }

  return {
    /** The old sources with titles here, each with the sources it could move to, the likeliest first. */
    async legacySources(): Promise<LegacySource[]> {
      const titles = await legacyTitleIds();
      if (titles.size === 0) return [];
      const { repositories, marketplace } = createRepositoriesApi();
      const results = await marketplace(await repositories.list()).catch(() => []);
      const listings = results.flatMap((result) => (result.ok ? result.extensions.map((extension) => ({ extension, url: result.url })) : []));
      const scripts = await fetchScriptRepositoryIndex().catch(() => [] as MarketplaceExtension[]);
      const installed = runtime.list().filter((source) => !isLegacySource(source.id));
      const installedIds = new Set(installed.map((source) => source.id));
      const out: LegacySource[] = [];
      for (const [id, ids] of titles) {
        const old = describe(id, scripts);
        const pool: Array<{ target: MigrationTarget; score: number }> = [];
        for (const source of installed) pool.push({ target: toTarget(source, true), score: sameSiteScore(old, source) });
        for (const { extension, url } of listings) {
          if (!extension.apkPackage || installedIds.has(extension.id) || extension.type !== "source") continue;
          if (pool.some((entry) => entry.target.id === extension.id)) continue;
          pool.push({ target: toTarget(extension, false, url), score: sameSiteScore(old, extension) });
        }
        // The old source's language first; an installed one before one still to install.
        const sameLang = (target: MigrationTarget) => !old.lang || !target.lang || target.lang === old.lang || target.lang === "all";
        const ranked = pool
          .filter(({ target, score }) => score > 0 || sameLang(target))
          .sort((a, b) => b.score - a.score || Number(sameLang(b.target)) - Number(sameLang(a.target)) || Number(b.target.installed) - Number(a.target.installed) || a.target.name.localeCompare(b.target.name));
        out.push({
          id,
          name: old.name,
          iconUrl: old.iconUrl,
          lang: old.lang,
          titleCount: ids.size,
          suggested: ranked[0] && ranked[0].score >= 0.85 ? ranked[0].target.id : null,
          targets: ranked.map(({ target }) => target),
        });
      }
      return out.sort((a, b) => b.titleCount - a.titleCount);
    },

    /** The old source's titles, as the library (or the offline copy) remembers them. */
    async legacyTitles(sourceId: string): Promise<MigrationTitle[]> {
      const ids = (await legacyTitleIds()).get(sourceId) ?? new Set<string>();
      const db = getDb();
      const out: MigrationTitle[] = [];
      for (const animeId of ids) {
        const entry = await db.select().from(library).where(and(eq(library.sourceId, sourceId), eq(library.animeId, animeId))).get();
        const cached = entry ? null : await db.select().from(cachedAnime).where(and(eq(cachedAnime.sourceId, sourceId), eq(cachedAnime.animeId, animeId))).get();
        const json = entry?.animeJson ?? cached?.animeJson;
        let anime: AnimeTitle | null = null;
        try {
          anime = json ? parseCachedTitle(sourceId, json) : null;
        } catch {
          anime = null;
        }
        // Progress or a rating with nothing describing the title: only its id is left, to look it up by hand.
        out.push({ animeId, anime: anime ?? ({ id: animeId, russianName: animeId } as AnimeTitle), category: (entry?.category as LibraryCategory | undefined) ?? null });
      }
      return out.sort((a, b) => (a.anime.russianName ?? "").localeCompare(b.anime.russianName ?? ""));
    },

    /** One title looked for on the new source: a confident match, else the closest few. */
    async find(targetId: string, anime: AnimeTitle): Promise<MigrationFind> {
      const names = allNamesOf(anime);
      const wanted: Comparable = { names, year: anime.year ?? null, type: anime.type ?? null };
      const results = new Map<string, AnimeTitle>();
      for (const query of searchQueriesFor(names, 2)) {
        try {
          for (const title of await runtime.search(targetId, { query })) if (!results.has(title.id)) results.set(title.id, title);
        } catch (error) {
          logger.warn("migration", `search on ${targetId} for "${query}" failed: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
      // A result's names also without the source's own tag: "Jujutsu Kaisen (TV)" is "Jujutsu Kaisen".
      const comparable = (title: AnimeTitle): Comparable => ({ names: [...new Set(allNamesOf(title).flatMap((name) => [name, withoutSourceTag(name)]))], year: title.year ?? null, type: title.type ?? null });
      for (const title of [...results.values()].filter((t) => t.year == null && scoreMatch({ names }, { names: allNamesOf(t) }) >= 0.7).slice(0, DETAIL_LOOKUPS)) {
        try {
          results.set(title.id, { ...title, ...(await runtime.getById(targetId, title.id)) });
        } catch {
          // Judged on what the search said.
        }
      }
      const all = [...results.values()];
      const scored = all.map((title) => ({ key: title.id, comparable: comparable(title) }));
      const sure = pickConfident(wanted, scored);
      const picked = sure ?? pickConfident(wanted, scored, PROBABLE_MATCH);
      const candidates = all
        .map((title) => ({ title, score: scoreMatch(wanted, comparable(title)) }))
        .sort((a, b) => b.score - a.score)
        .slice(0, CANDIDATES)
        .map(({ title }) => title);
      return { match: picked ? results.get(picked.key) ?? null : null, sure: !!sure, candidates };
    },

    /** Moves each paired title's data from the old source to the new one. */
    async apply(fromId: string, toId: string, pairs: MigrationPair[]): Promise<MigrationReport> {
      const report: MigrationReport = { moved: 0, failed: [], episodesUnmatched: 0 };
      for (const pair of pairs) {
        try {
          report.episodesUnmatched += await moveTitle(runtime, fromId, pair.animeId, toId, pair.target);
          report.moved++;
        } catch (error) {
          logger.warn("migration", `${fromId}/${pair.animeId} -> ${toId}/${pair.target.id} failed: ${error instanceof Error ? error.message : String(error)}`);
          report.failed.push(pair.animeId);
        }
      }
      logger.info("migration", `${fromId} -> ${toId}: ${report.moved} moved, ${report.failed.length} failed, ${report.episodesUnmatched} episodes without a counterpart`);
      requestSync();
      return report;
    },
  };
}

/** The group an episode watched under `translation` (or in group `groupTitle`) should land in. */
function groupFor(groups: PlaybackGroup[], number: number, translation: string | null, groupTitle: string | null): { groupId: string; episodeId: string } | null {
  const withEpisode = groups.filter((group) => group.episodes.some((episode) => episode.number === number));
  const norm = (value: string | null) => (value ?? "").toLowerCase().replace(/[^a-z0-9а-яё]/g, "");
  const preferred = withEpisode.find((group) => (translation && norm(group.title) === norm(translation)) || (groupTitle && norm(group.title) === norm(groupTitle))) ?? withEpisode[0];
  const episode = preferred?.episodes.find((item) => item.number === number);
  return preferred && episode ? { groupId: preferred.id, episodeId: episode.id } : null;
}

/** Moves one title; returns how many episodes (progress or downloads) found no counterpart. */
async function moveTitle(runtime: ExtensionRuntime, fromId: string, oldId: string, toId: string, target: AnimeTitle): Promise<number> {
  const db = getDb();
  const newId = target.id;
  const full = await runtime.getById(toId, newId).catch(() => null);
  const anime: AnimeTitle = { ...target, ...full };
  const progress = await db.select().from(watchProgress).where(and(eq(watchProgress.sourceId, fromId), eq(watchProgress.titleId, oldId))).all();
  const downloads = await db.select().from(downloadedEpisodes).where(and(eq(downloadedEpisodes.sourceId, fromId), eq(downloadedEpisodes.animeId, oldId))).all();
  const oldGroups = await db.select().from(cachedPlaybackGroups).where(and(eq(cachedPlaybackGroups.sourceId, fromId), eq(cachedPlaybackGroups.animeId, oldId))).get();
  const oldGroupTitles = new Map<string, string>();
  try {
    for (const group of oldGroups ? (JSON.parse(oldGroups.groupsJson) as PlaybackGroup[]) : []) oldGroupTitles.set(group.id, group.title);
  } catch {
    // No names for the old groups: episodes land in the first group that has them.
  }
  // Only fetched when there are episodes to place.
  const groups = progress.length + downloads.length > 0 ? await runtime.getPlaybackGroups(toId, newId) : [];
  // No episodes at all on the new title (not out yet there, or the source answered with nothing):
  // placing none of them would drop all the progress. Nothing is touched; the title stays where it was.
  if (progress.length + downloads.length > 0 && !groups.some((group) => group.episodes.length > 0)) {
    throw new Error("the new source lists no episodes for this title");
  }
  let unmatched = 0;

  for (const row of progress) {
    const placed = groupFor(groups, row.episodeNumber, row.translation, row.groupId ? oldGroupTitles.get(row.groupId) ?? null : null);
    if (!placed) {
      unmatched++;
      continue;
    }
    await db
      .insert(watchProgress)
      .values({ ...row, sourceId: toId, titleId: newId, episodeId: placed.episodeId, groupId: placed.groupId, changeSeq: 0 })
      .onConflictDoNothing()
      .run();
    await db.delete(watchProgress).where(and(eq(watchProgress.sourceId, fromId), eq(watchProgress.titleId, oldId), eq(watchProgress.episodeId, row.episodeId))).run();
  }

  // An episode the new source does not have: its progress goes with the title it belonged to.
  if (progress.length > 0) await db.delete(watchProgress).where(and(eq(watchProgress.sourceId, fromId), eq(watchProgress.titleId, oldId))).run();

  const rating = await db.select().from(titleRatings).where(and(eq(titleRatings.sourceId, fromId), eq(titleRatings.animeId, oldId))).get();
  if (rating) {
    await db.insert(titleRatings).values({ sourceId: toId, animeId: newId, rating: rating.rating, ratedAt: rating.ratedAt }).onConflictDoNothing().run();
    await db.delete(titleRatings).where(and(eq(titleRatings.sourceId, fromId), eq(titleRatings.animeId, oldId))).run();
  }

  for (const link of await db.select().from(trackerLinks).where(and(eq(trackerLinks.sourceId, fromId), eq(trackerLinks.animeId, oldId))).all()) {
    await db.insert(trackerLinks).values({ ...link, sourceId: toId, animeId: newId }).onConflictDoNothing().run();
  }
  await db.delete(trackerLinks).where(and(eq(trackerLinks.sourceId, fromId), eq(trackerLinks.animeId, oldId))).run();

  // The bell carries over; what was known of the episode count is the old site's, learned anew.
  const watch = await db.select().from(episodeWatch).where(and(eq(episodeWatch.sourceId, fromId), eq(episodeWatch.animeId, oldId))).get();
  if (watch) {
    await db.insert(episodeWatch).values({ sourceId: toId, animeId: newId, bell: watch.bell }).onConflictDoNothing().run();
    await db.delete(episodeWatch).where(and(eq(episodeWatch.sourceId, fromId), eq(episodeWatch.animeId, oldId))).run();
  }

  let keptDownloads = 0;
  for (const row of downloads) {
    const oldTitle = oldGroupTitles.get(row.groupId) ?? null;
    const placed = groupFor(groups, row.episodeNumber, oldTitle, oldTitle);
    if (!placed) {
      // Left where it is: still playable from the old title's offline copy.
      unmatched++;
      keptDownloads++;
      continue;
    }
    // The new title has this episode downloaded already (a file of its own): the old one stays with
    // the old title too, rather than losing its row while the file stays on disk.
    const taken = await db.select({ episodeId: downloadedEpisodes.episodeId }).from(downloadedEpisodes).where(and(eq(downloadedEpisodes.sourceId, toId), eq(downloadedEpisodes.animeId, newId), eq(downloadedEpisodes.episodeId, placed.episodeId))).get();
    if (taken) {
      keptDownloads++;
      continue;
    }
    await db
      .insert(downloadedEpisodes)
      .values({ ...row, sourceId: toId, animeId: newId, groupId: placed.groupId, episodeId: placed.episodeId })
      .onConflictDoNothing()
      .run();
    await db.delete(downloadedEpisodes).where(and(eq(downloadedEpisodes.sourceId, fromId), eq(downloadedEpisodes.animeId, oldId), eq(downloadedEpisodes.episodeId, row.episodeId))).run();
  }
  if (downloads.length > 0) {
    // The new title's offline copy, so its downloads show offline like the old ones did.
    const now = Date.now();
    await cacheAnime(toId, newId, full ?? target);
    await db.insert(cachedPlaybackGroups).values({ sourceId: toId, animeId: newId, groupsJson: JSON.stringify(groups), cachedAt: now }).onConflictDoUpdate({ target: [cachedPlaybackGroups.sourceId, cachedPlaybackGroups.animeId], set: { groupsJson: JSON.stringify(groups), cachedAt: now } }).run();
  }
  if (keptDownloads === 0) {
    await db.delete(cachedAnime).where(and(eq(cachedAnime.sourceId, fromId), eq(cachedAnime.animeId, oldId))).run();
    await db.delete(cachedPlaybackGroups).where(and(eq(cachedPlaybackGroups.sourceId, fromId), eq(cachedPlaybackGroups.animeId, oldId))).run();
  }

  // The library entry moves last: if anything above fails, the title is still in the library on the
  // old source, as the report says, and moving it again picks up what is left (every insert above
  // skips what is already there).
  const entry = await db.select().from(library).where(and(eq(library.sourceId, fromId), eq(library.animeId, oldId))).get();
  if (entry) {
    // Already on the new source too (added there by hand): it keeps its own category.
    await db
      .insert(library)
      .values({ sourceId: toId, animeId: newId, category: entry.category, addedAt: entry.addedAt, animeJson: JSON.stringify(anime) })
      .onConflictDoNothing()
      .run();
    await db.delete(library).where(and(eq(library.sourceId, fromId), eq(library.animeId, oldId))).run();
  }
  return unmatched;
}
