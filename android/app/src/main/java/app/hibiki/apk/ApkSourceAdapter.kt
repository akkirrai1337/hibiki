package app.hibiki.apk

import android.util.Log
import eu.kanade.tachiyomi.animesource.AnimeCatalogueSource
import eu.kanade.tachiyomi.animesource.model.ChapterType
import eu.kanade.tachiyomi.animesource.model.FetchType
import eu.kanade.tachiyomi.animesource.model.Hoster
import eu.kanade.tachiyomi.animesource.model.HttpServer
import eu.kanade.tachiyomi.animesource.model.SAnime
import eu.kanade.tachiyomi.animesource.model.SEpisode
import eu.kanade.tachiyomi.animesource.model.TimeStamp
import eu.kanade.tachiyomi.animesource.model.Track
import eu.kanade.tachiyomi.animesource.model.Video
import eu.kanade.tachiyomi.animesource.online.AnimeHttpSource
import eu.kanade.tachiyomi.network.NetworkFailureLog
import eu.kanade.tachiyomi.network.NetworkHelper
import eu.kanade.tachiyomi.network.await
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.asCoroutineDispatcher
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.JsonObject
import okhttp3.Request
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.ConcurrentHashMap

/** A third-party extension failed while running, or ran out of time. */
class ApkSourceException(message: String, cause: Throwable? = null) : IllegalStateException(message, cause)

/**
 * One APK source as the page sees a source: the same calls a JS source answers (search, latest,
 * title, episode groups, player links, filters), answered in the shared/types.ts shapes as JSON.
 * The Aniyomi side follows the Kotlin Hibiki app's adapter: page-based catalogues served by offset,
 * the v16 hoster flow for videos, lazy videos resolved by the source, every call off the caller's
 * thread with a deadline (extensions are third-party code: they block, hang, or throw linkage errors).
 */
class ApkSourceAdapter(
    val extension: InstalledApkExtension,
    private val source: AnimeCatalogueSource,
) {
    /** "apk:<Aniyomi source id>" - the ids are already unique across extensions (Aniyomi hashes name, lang and version into them). */
    val id: String = "apk:${java.lang.Long.toUnsignedString(source.id)}"
    val name: String get() = source.name
    val lang: String get() = source.lang
    val supportsLatest: Boolean get() = source.supportsLatest
    val aniyomiSourceId: Long get() = source.id
    val catalogue: AnimeCatalogueSource get() = source
    val baseUrl: String? get() = runCatching { (source as? AnimeHttpSource)?.baseUrl }.getOrNull()?.takeIf(String::isNotBlank)

    private val pageCache = LinkedHashMap<String, CachedPages>(16, 0.75f, true)
    private val paginationMutex = Mutex()
    private val fetchTypes = ConcurrentHashMap<String, FetchType>()
    private val typeCache = ConcurrentHashMap<String, String>()
    /**
     * The titles as the source gave them: the page asks by title id alone, the source is handed back
     * all of it, as Aniyomi does. Also where a cover comes from when the details have none - an
     * extension builds a fresh SAnime there and fills in the text only (Anikoto).
     */
    private val titles = ApkTitleMemory.of(id)
    /** The episodes listed so far, likewise: the page asks for links by episode id alone. */
    private val episodes = ConcurrentHashMap<String, SEpisode>()
    /** A title's seasons by group id, kept from listing them so one season's episodes can be asked for alone. */
    private val seasonsByTitle = ConcurrentHashMap<String, Map<String, SAnime>>()

    fun info(settings: JSONArray = JSONArray()): JSONObject = JSONObject().apply {
        put("id", id)
        put("name", name)
        put("version", extension.versionName)
        put("lang", lang)
        put("isNsfw", extension.isNsfw)
        put("capabilities", JSONArray().apply {
            put("PLAYBACK")
            if (supportsLatest) put("LATEST_RELEASES")
        })
        put("settings", settings)
        put("website", baseUrl ?: JSONObject.NULL)
        put("packageName", extension.packageName)
    }

    /** SearchRequest -> AnimeTitle[]. No query and no filters is the source's popular list; sort "latest" its latest updates. */
    suspend fun search(request: JSONObject): JSONArray {
        val limit = request.optInt("limit", 24).coerceIn(0, MAX_PAGE_SIZE)
        if (limit == 0) return JSONArray()
        val offset = request.optInt("offset", 0).coerceAtLeast(0)
        val query = request.optString("query", "").trim()
        val filters = request.optJSONObject("filters") ?: JSONObject()
        val latest = request.optString("sort", "") == SORT_LATEST && supportsLatest && query.isEmpty() && filters.length() == 0
        val key = (if (latest) "latest" else "q:$query") + "|" + ApkFilters.cacheKey(filters)
        return guarded("search") {
            paginationMutex.withLock {
                val cached = pageCache.getOrPut(key) { CachedPages() }
                while (cached.titles.size < offset + limit && !cached.finished) {
                    val page = cached.nextPage
                    val result = when {
                        latest -> source.getLatestUpdates(page)
                        query.isEmpty() && filters.length() == 0 -> source.getPopularAnime(page)
                        else -> {
                            // A fresh list per request: the extension keeps filter state in it.
                            val list = source.getFilterList()
                            ApkFilters.apply(list, filters)
                            source.getSearchAnime(page, query, list)
                        }
                    }
                    cached.titles += result.animes.map(::listed)
                    cached.nextPage = page + 1
                    cached.finished = !result.hasNextPage || result.animes.isEmpty()
                }
                while (pageCache.size > MAX_CACHED_QUERIES) pageCache.remove(pageCache.keys.first())
                JSONArray(cached.titles.drop(offset).take(limit))
            }
        }
    }

    suspend fun latest(limit: Int): JSONArray {
        if (!supportsLatest || limit <= 0) return JSONArray()
        return guarded("latest") { JSONArray(source.getLatestUpdates(1).animes.take(limit.coerceAtMost(MAX_PAGE_SIZE)).map(::listed)) }
    }

    /** SearchFilterCatalog: the source's own filters; "Popular" / "Latest" as the catalogue's orders. */
    suspend fun filterCatalog(): JSONObject {
        val filters = guarded("filters") { ApkFilters.describe(source.getFilterList()) }
        return JSONObject().apply {
            put("sortOptions", JSONArray().apply {
                put(JSONObject().put("id", SORT_POPULAR).put("title", "Popular"))
                if (supportsLatest) put(JSONObject().put("id", SORT_LATEST).put("title", "Latest"))
            })
            put("filters", filters)
        }
    }

    suspend fun getById(titleId: String): JSONObject {
        val anime = titles.get(titleId)
        return coroutineScope {
            // Beside the details, not after them: the title's page should not wait on its extras.
            val similar = async { similarTitles(titleId) }
            val title = guarded("details") {
                val details = details(anime)
                fetchTypes[titleId] = details.fetch_type
                // Some extensions rewrite the URL while loading details; the title keeps the id it was asked
                // for - the catalogue, the library and downloads all know it by that one.
                titles.remember(titleId, details, opened = true)
                toTitle(details, fallbackId = titleId).put("id", titleId)
            }
            title.put("similarAnime", similar.await())
        }
    }

    /**
     * Titles the extension lists beside this one. An extensions-lib 17 source that groups them itself
     * (supportsRelatedAnime) is asked first; otherwise Komikku's v16 fetchRelatedAnimeList, which by
     * default is the title's own page read with the extension's catalogue parser - sites mostly show
     * "you may also like" cards in the catalogue's own markup there. An extension that can't (no such
     * cards, a JSON API) answers with nothing or an error, and the page simply has no such section.
     * Never more than RELATED_TIMEOUT_MS of the page's time.
     */
    private suspend fun similarTitles(titleId: String): JSONArray {
        val grouped = source.supportsRelatedAnime
        if (!grouped && (!source.supportsRelatedAnimes || source.disableRelatedAnimes)) return JSONArray()
        val anime = titles.get(titleId)
        val related = try {
            withTimeoutOrNull(RELATED_TIMEOUT_MS) {
                if (grouped) source.getRelatedAnimeList(anime).flatMap { it.animes } else source.fetchRelatedAnimeList(anime)
            }.orEmpty()
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Throwable) {
            Log.d(TAG, "${source.name}: no related titles (${error.message})")
            emptyList()
        }
        val seen = mutableSetOf(titleId)
        val out = JSONArray()
        for (item in related) {
            val url = runCatching { item.url }.getOrNull()?.takeIf(String::isNotBlank) ?: continue
            val name = runCatching { item.title }.getOrNull()?.takeIf(String::isNotBlank) ?: continue
            if (!seen.add(url)) continue
            titles.remember(url, item, opened = false)
            out.put(JSONObject().apply {
                put("id", url)
                put("title", name)
                put("posterUrl", ApkImageProxy.wrap(id, item.thumbnail_url?.takeIf(String::isNotBlank)) ?: JSONObject.NULL)
            })
            if (out.length() >= MAX_RELATED) break
        }
        return out
    }

    // extensions-lib 17 entry points, as Aniyomi calls them. A source built against an older lib
    // answers through the defaults, which fall back to getAnimeDetails / getEpisodeList.
    private suspend fun details(anime: SAnime): SAnime =
        source.getAnimeEpisodeUpdate(anime, emptyList(), fetchDetails = true, fetchEpisodes = false).anime

    private suspend fun episodeList(anime: SAnime): List<SEpisode> =
        source.getAnimeEpisodeUpdate(anime, emptyList(), fetchDetails = false, fetchEpisodes = true).episodes

    /**
     * The title's episodes in groups: one group when the title lists episodes, else one per season,
     * seasons within seasons flattened into one list named by their path ("Season 2 · Part 1"). Ids
     * follow the position: "season-2", "season-2-1" - what progress and downloads are kept under.
     * `lazy` lists the seasons without their episodes (`pending`), for the page to ask for one season
     * at a time (groupEpisodes); a title that lists episodes directly always comes with them.
     */
    suspend fun playbackGroups(titleId: String, lazy: Boolean = false): JSONArray {
        // The details tell whether the title lists seasons or episodes directly.
        val fetchType = fetchTypes[titleId] ?: guarded("details") { details(titles.get(titleId)) }.let { details ->
            titles.remember(titleId, details, opened = true)
            details.fetch_type.also { fetchTypes[titleId] = it }
        }
        val anime = titles.get(titleId)
        if (fetchType == FetchType.Seasons) {
            val seasons = guarded("season list") { seasonsOf(anime, "season", null, 0) }
            seasonsByTitle[titleId] = seasons.associate { it.id to it.season }
            if (lazy) {
                return JSONArray(seasons.map { season ->
                    JSONObject().put("id", season.id).put("title", season.title).put("episodes", JSONArray()).put("pending", true)
                })
            }
            val groups = coroutineScope {
                seasons.map { season ->
                    async {
                        val episodes = toEpisodes(guarded("episode list") { episodeList(season.season) })
                        if (episodes.length() == 0) return@async null
                        JSONObject().put("id", season.id).put("title", season.title).put("episodes", episodes)
                    }
                }.awaitAll().filterNotNull()
            }
            return JSONArray(groups)
        }
        val episodes = toEpisodes(guarded("episode list") { episodeList(anime) })
        if (episodes.length() == 0) return JSONArray()
        return JSONArray().put(JSONObject().put("id", EPISODES_GROUP).put("title", source.name).put("episodes", episodes))
    }

    /** One group's episodes, for a page that listed the groups lazily. */
    suspend fun groupEpisodes(titleId: String, groupId: String): JSONArray {
        if (groupId == EPISODES_GROUP) return toEpisodes(guarded("episode list") { episodeList(titles.get(titleId)) })
        val season = seasonsByTitle[titleId]?.get(groupId)
            ?: run { playbackGroups(titleId, lazy = true); seasonsByTitle[titleId]?.get(groupId) }
            ?: throw ApkSourceException("${source.name} lists no $groupId for this title")
        return toEpisodes(guarded("episode list") { episodeList(season) })
    }

    private data class Season(val id: String, val title: String, val season: SAnime)

    /** The seasons under `anime`, and under any of them that lists seasons again, in order. */
    private suspend fun seasonsOf(anime: SAnime, idPrefix: String, titlePrefix: String?, depth: Int): List<Season> {
        val seasons = source.getAnimeSeasonUpdate(anime, emptyList(), fetchDetails = false, fetchSeasons = true).seasons
        return seasons.flatMapIndexed { index, season ->
            val id = "$idPrefix-${index + 1}"
            val own = runCatching { season.title }.getOrNull()?.takeIf(String::isNotBlank) ?: "Season ${index + 1}"
            val title = titlePrefix?.let { "$it · $own" } ?: own
            val nested = depth < MAX_SEASON_DEPTH && runCatching { season.fetch_type }.getOrNull() == FetchType.Seasons
            if (nested) seasonsOf(season, id, title, depth + 1) else listOf(Season(id, title, season))
        }
    }

    suspend fun playerLinks(titleId: String?, episodeId: String): JSONArray {
        // The episode list is what tells an episode's number and name, and it is only read when the
        // title's page or the player's episode picker asks for it. Opened straight from "continue
        // watching" after a restart, neither has - and the extension used to be handed "Episode 0",
        // which a source building its request from the number answers with the wrong episode or none.
        if (!episodes.containsKey(episodeId) && !titleId.isNullOrBlank()) {
            try {
                playbackGroups(titleId)
            } catch (cancelled: kotlinx.coroutines.CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                // No list, no number: the links are still asked for by the episode's own id.
            }
        }
        val known = episodes[episodeId]
        val number = known?.episode_number?.toDouble() ?: 0.0
        // A copy: a source may fill in what it is given.
        val episode = SEpisode.create().apply {
            url = episodeId
            if (known != null) copyFrom(known)
            name = known?.name?.takeIf(String::isNotBlank) ?: "Episode ${formatNumber(number)}"
            episode_number = number.toFloat()
        }
        val startedAt = System.currentTimeMillis()
        return playable(loadVideos(sortedHosters(episode)), startedAt)
    }

    /**
     * One player of an episode, for a source built into the app that lists the players itself
     * (core/builtin): opened by its page's address, or, when that is not enough for the extension,
     * found by name among the hosters of `episodeId`.
     */
    suspend fun hosterLinks(url: String, name: String, episodeId: String?): JSONArray {
        val startedAt = System.currentTimeMillis()
        val hoster = if (episodeId == null) {
            Hoster(hosterUrl = url, hosterName = name, internalData = url, memo = JsonObject(emptyMap()))
        } else {
            val episode = SEpisode.create().apply {
                this.url = episodeId
                this.name = name
            }
            guarded("hoster list") { source.getHosterList(episode) }.firstOrNull { it.hosterName.trim() == name.trim() }
                ?: throw ApkSourceException("${source.name} does not list $name")
        }
        return playable(loadVideos(listOf(hoster)), startedAt)
    }

    private suspend fun playable(videos: List<HostedVideo>, startedAt: Long): JSONArray {
        val links = coroutineScope { videos.map { hosted -> async { toPlayerLinks(hosted) } }.awaitAll() }.flatten()
        if (links.isEmpty() && videos.isNotEmpty() && videos.all { isTorrent(it.video.videoUrl.ifBlank { it.video.url }) }) {
            throw ApkSourceException("${source.name} offers only torrents, which the app cannot play")
        }
        if (links.isEmpty()) {
            // Extensions swallow their own network errors and return nothing; the client kept them.
            val cause = NetworkFailureLog.summary(startedAt)
            throw ApkSourceException("${source.name} returned no playable videos" + (cause?.let { " ($it)" } ?: ""))
        }
        return JSONArray(links)
    }

    // --- Aniyomi -> shared/types.ts ---------------------------------------------------------------

    /** A title out of a list. */
    private fun listed(anime: SAnime): JSONObject = toTitle(anime).also { titles.remember(it.getString("id"), anime, opened = false) }

    private fun toTitle(anime: SAnime, fallbackId: String? = null): JSONObject {
        // Some extensions return a fresh SAnime from getAnimeDetails() without its lateinit URL.
        val url = runCatching { anime.url }.getOrNull()?.takeIf(String::isNotBlank) ?: fallbackId.orEmpty()
        val title = runCatching { anime.title }.getOrNull()?.takeIf(String::isNotBlank) ?: url
        val pageUrl = runCatching { (source as? AnimeHttpSource)?.getAnimeUrl(anime) }.getOrNull()?.takeIf { it.startsWith("http") }
        return JSONObject().apply {
            put("id", url)
            put("sourceId", id)
            put("originalName", title)
            // A listing's cover is kept; details that come without one fall back to it.
            val thumbnail = runCatching { anime.thumbnail_url }.getOrNull()?.takeIf(String::isNotBlank)
            val cover = thumbnail ?: titles.thumbnail(url) ?: fallbackId?.let(titles::thumbnail)
            // Through the app, with the source's headers and cookies (see ApkImageProxy).
            put("posterUrl", ApkImageProxy.wrap(id, cover) ?: JSONObject.NULL)
            put("pageUrl", pageUrl ?: JSONObject.NULL)
            put("status", when (anime.status) {
                SAnime.ONGOING -> "ongoing"
                SAnime.COMPLETED, SAnime.PUBLISHING_FINISHED -> "completed"
                else -> JSONObject.NULL
            })
            val (description, score) = splitScoreLine(anime.description?.takeIf(String::isNotBlank))
            put("description", description ?: JSONObject.NULL)
            if (score != null) {
                put("ratings", JSONArray().put(JSONObject().put("source", SCORE_LINE_SOURCE).put("value", score)))
            }
            put("genres", JSONArray(anime.getGenres().orEmpty()))
            val background = runCatching { anime.background_url }.getOrNull()?.takeIf(String::isNotBlank)
            put("backdropUrl", ApkImageProxy.wrap(id, background) ?: JSONObject.NULL)
            put("studios", JSONArray(studiosOf(anime)))
        }
    }

    /** Who made it, as the source names them: the author and the artist fields, which anime sources fill with studios. */
    private fun studiosOf(anime: SAnime): List<String> =
        listOfNotNull(runCatching { anime.author }.getOrNull(), runCatching { anime.artist }.getOrNull())
            .flatMap { it.split(',') }
            .map(String::trim)
            .filter(String::isNotEmpty)
            .distinctBy(String::lowercase)

    /**
     * The score some extensions put into the description as text: five stars, filled to the score
     * halved, then the number ("★★★★★ 9.63", the Zoro/Anikoto themes' "score position"), at the top
     * or the bottom. Taken out of the text and returned as the number, so the page shows it as a
     * rating like any other and the description starts with the story.
     */
    private fun splitScoreLine(description: String?): Pair<String?, Double?> {
        if (description == null) return null to null
        val lines = description.lines()
        val index = listOf(lines.indexOfFirst { it.isNotBlank() }, lines.indexOfLast { it.isNotBlank() })
            .firstOrNull { it >= 0 && SCORE_LINE.matches(lines[it].trim()) } ?: return description to null
        val score = SCORE_LINE.matchEntire(lines[index].trim())?.groupValues?.get(1)?.toDoubleOrNull()
            ?.takeIf { it > 0.0 && it <= 10.0 } ?: return description to null
        val rest = lines.filterIndexed { i, _ -> i != index }.joinToString("\n").trim()
        return rest.takeIf(String::isNotEmpty) to score
    }

    private fun toEpisodes(list: List<SEpisode>): JSONArray {
        val out = JSONArray()
        list.forEachIndexed { index, episode ->
            val url = runCatching { episode.url }.getOrNull()?.takeIf(String::isNotBlank) ?: return@forEachIndexed
            // Aniyomi sources list the newest first, and say -1 for a number they do not know: counted
            // from the end, so a new episode takes the next number instead of renumbering all the others.
            val number = episode.episode_number.toDouble().takeIf { it.isFinite() && it >= 0.0 } ?: (list.size - index).toDouble()
            val name = runCatching { episode.name }.getOrNull()?.takeIf(String::isNotBlank)
            episodes[url] = episode.remembered(number, name)
            out.put(JSONObject().apply {
                put("id", url)
                put("number", number)
                put("title", name ?: JSONObject.NULL)
                episode.date_upload.takeIf { it > 0L }?.let { put("airedAt", it) }
                if (runCatching { episode.fillermark }.getOrDefault(false)) put("filler", true)
                runCatching { episode.scanlator }.getOrNull()?.trim()?.takeIf(String::isNotEmpty)?.let { put("team", it) }
                runCatching { episode.summary }.getOrNull()?.trim()?.takeIf(String::isNotEmpty)?.let { put("summary", it) }
                ApkImageProxy.wrap(id, runCatching { episode.preview_url }.getOrNull()?.takeIf(String::isNotBlank))?.let { put("previewUrl", it) }
            })
        }
        return out
    }

    /** A video with the hoster it was listed under, when the source has hosters. */
    private data class HostedVideo(val video: Video, val hosterName: String?)

    private suspend fun toPlayerLinks(hosted: HostedVideo): List<JSONObject> {
        val video = hosted.video
        val directUrl = video.videoUrl.takeIf(String::isNotBlank)
        val url = directUrl ?: video.url
        if (url.isBlank() || isTorrent(url)) return emptyList()
        // A header value must be ASCII on the wire; sources put raw page addresses (Arabic, Cyrillic) in Referer.
        val headers = video.headers?.toMultimap()?.mapValues { (_, values) -> asciiHeaderValue(values.joinToString(", ")) }.orEmpty()
        val link = JSONObject().apply {
            put("url", url)
            // Aniyomi video URLs are streams, not embed pages; only a page URL the source never resolved is an embed.
            put("type", if (directUrl != null) streamType(directUrl, headers) else "EMBED")
            put("quality", video.quality.takeIf(String::isNotBlank) ?: JSONObject.NULL)
            put("headers", JSONObject(headers))
            // The hoster is the server or dub the video comes from: the player the person picks. A
            // source without hosters is one player named after the source.
            put("playerName", hosted.hosterName ?: source.name)
            put("segments", JSONArray(video.timestamps.mapNotNull(::toSegment).sortedBy { it.getLong("startMs") }))
            put("subtitles", JSONArray(video.subtitleTracks.filter { it.url.isNotBlank() }.map { track ->
                JSONObject().apply {
                    put("url", track.url)
                    put("label", track.lang.takeIf(String::isNotBlank) ?: JSONObject.NULL)
                    put("language", track.lang.takeIf(String::isNotBlank) ?: JSONObject.NULL)
                    put("headers", JSONObject(headers))
                }
            }))
        }
        // Sound that comes as its own stream beside a video-only one. Each track becomes a link of its
        // own, so the player's audio-track menu switches between them; a lone track needs no name.
        val audioTracks = video.audioTracks.filter { it.url.isNotBlank() }.distinctBy { it.url }
        if (audioTracks.isEmpty()) return listOf(link)
        val names = audioTrackNames(audioTracks)
        return audioTracks.mapIndexed { index, track ->
            JSONObject(link.toString()).apply {
                put("audioUrl", track.url)
                put("audioHeaders", JSONObject(headers))
                if (audioTracks.size > 1) put("audioTrack", names[index])
            }
        }
    }

    private fun isTorrent(url: String): Boolean {
        val lower = url.trim().lowercase()
        return lower.startsWith("magnet:") || lower.substringBefore('?').substringBefore('#').endsWith(".torrent")
    }

    /** Non-ASCII characters percent-encoded as UTF-8, which is what a browser sends for such an address. */
    private fun asciiHeaderValue(value: String): String {
        if (value.all { it in ' '..'~' || it == '\t' }) return value
        return buildString {
            value.forEach { char ->
                if (char in ' '..'~' || char == '\t') append(char)
                else char.toString().toByteArray(Charsets.UTF_8).forEach { append('%').append("%02X".format(it.toInt() and 0xFF)) }
            }
        }
    }

    /** Track names as the source gives them, numbered where two share one. */
    private fun audioTrackNames(tracks: List<Track>): List<String> {
        val seen = mutableMapOf<String, Int>()
        return tracks.mapIndexed { index, track ->
            val name = track.lang.trim().ifEmpty { "Audio ${index + 1}" }
            val count = (seen[name] ?: 0) + 1
            seen[name] = count
            if (count > 1) "$name $count" else name
        }
    }

    /** Streams are usually known by extension; bare URLs (a local proxy, say) are sniffed. */
    private suspend fun streamType(url: String, headers: Map<String, String>): String {
        val lower = url.lowercase()
        val path = lower.substringBefore('?').substringBefore('#')
        return when {
            ".m3u8" in lower -> "DIRECT_HLS"
            path.endsWith(".mpd") -> "DIRECT_DASH"
            MEDIA_EXTENSIONS.any(path::endsWith) -> "DIRECT_MP4"
            else -> typeCache[url] ?: sniffType(url, headers).also { typeCache[url] = it }
        }
    }

    private suspend fun sniffType(url: String, headers: Map<String, String>): String {
        // A URL or header OkHttp refuses is no reason to lose the video: it is played as a plain stream.
        val request = runCatching {
            Request.Builder().url(url).header("Range", "bytes=0-255").apply { headers.forEach { (name, value) -> header(name, value) } }.build()
        }.getOrElse { return "DIRECT_MP4" }
        return withTimeoutOrNull(SNIFF_TIMEOUT_MS) {
            runCatching {
                NetworkHelper.instance().client.newCall(request).await().use { response ->
                    val contentType = response.header("Content-Type").orEmpty().lowercase()
                    val head = response.body.source().let { it.request(256); it.buffer.snapshot().utf8() }
                    when {
                        contentType.contains("mpegurl") || head.startsWith("#EXTM3U") -> "DIRECT_HLS"
                        contentType.contains("dash+xml") || head.contains("<MPD") -> "DIRECT_DASH"
                        else -> "DIRECT_MP4"
                    }
                }
            }.getOrDefault("DIRECT_MP4")
        } ?: "DIRECT_MP4"
    }

    /**
     * The v16 flow: each hoster's videos, then lazy videos finished by the
     * source. One failing hoster must not hide the others; its error surfaces only if nothing worked.
     */
    private suspend fun loadVideos(hosters: List<Hoster>): List<HostedVideo> {
        val http = source as? AnimeHttpSource
        var firstError: Throwable? = null
        val listed = coroutineScope {
            hosters.map { hoster ->
                val hosterName = hoster.hosterName.trim().takeIf { it.isNotEmpty() && it != Hoster.NO_HOSTER_LIST }
                async {
                    try {
                        val videos = hoster.videoList
                            ?.let { preset -> http?.let { runCatching { it.sortedVideos(preset) }.getOrDefault(preset) } ?: preset }
                            ?: guarded("video list") { source.getVideoList(hoster) }
                        videos.map { HostedVideo(it, hosterName) }
                    } catch (cancelled: CancellationException) {
                        throw cancelled
                    } catch (error: Exception) {
                        Log.w(TAG, "${source.name}: hoster ${hosterName ?: "-"} failed: ${error.message}")
                        if (firstError == null) firstError = error
                        emptyList()
                    }
                }
            }.awaitAll().flatten()
        }
        val resolved = coroutineScope {
            listed.chunked(RESOLVE_PARALLELISM).flatMap { batch ->
                batch.map { hosted ->
                    val video = hosted.video
                    async {
                        // Lazy: no URL yet, or data (v16 internalData, v17 memo) the source still has to finish
                        // it from. A video the source marked initialized is final.
                        val lazy = video.videoUrl.isBlank() ||
                            (!video.initialized && (video.internalData.isNotBlank() || video.memo.isNotEmpty()))
                        if (http == null || !lazy) {
                            hosted
                        } else {
                            try {
                                guarded("video resolve") {
                                    val finished = http.resolveVideo(video)
                                    // v14 sources list a page and fetch the stream URL separately.
                                    if (finished != null && finished.videoUrl.isBlank() && finished.url.isNotBlank()) {
                                        @Suppress("DEPRECATION")
                                        val streamUrl = http.getVideoUrl(finished).takeIf(String::isNotBlank)
                                        streamUrl?.let { finished.withStreamUrl(it) } ?: finished
                                    } else {
                                        finished
                                    }
                                }?.let { hosted.copy(video = it) }
                            } catch (cancelled: CancellationException) {
                                throw cancelled
                            } catch (error: Exception) {
                                Log.w(TAG, "${source.name}: resolving a video failed: ${error.message}")
                                if (firstError == null) firstError = error
                                null
                            }
                        }
                    }
                }.awaitAll()
            }.filterNotNull()
        }
        if (resolved.isEmpty()) firstError?.let { throw it }
        return resolved.map { hosted ->
            if (http == null || !hosted.video.usesHttpServer()) return@map hosted
            val port = httpServerPort(http) ?: return@map null
            hosted.copy(video = hosted.video.copyHttpServer(port))
        }.filterNotNull()
    }

    private suspend fun sortedHosters(episode: SEpisode): List<Hoster> {
        val hosters = guarded("hoster list") { source.getHosterList(episode) }
        return (source as? AnimeHttpSource)?.let { runCatching { it.sortedHosters(hosters) }.getOrNull() } ?: hosters
    }

    private fun Video.withStreamUrl(streamUrl: String) = copy(videoUrl = streamUrl, initialized = true, memo = memo)

    /**
     * extensions-lib 17: videos at HttpServer.PLACEHOLDER_URL are served by the source's own local
     * server. One per source, started on first need and kept for the app's life, as Aniyomi keeps it
     * for the player's; null when the source has none or it would not start.
     */
    private fun httpServerPort(http: AnimeHttpSource): Int? = synchronized(this) {
        val server = httpServer?.takeIf { it.isRunning() }
            ?: runCatching { http.createHttpServer()?.also { it.start() } }
                .onFailure { Log.w(TAG, "${source.name}: http server failed: ${it.message}") }
                .getOrNull()
                ?.takeIf { it.isRunning() }
                ?.also { httpServer = it }
        server?.listeningPort
    }

    private var httpServer: HttpServer? = null

    private suspend fun <T> guarded(operation: String, block: suspend () -> T): T {
        val work = scope.async { block() }
        try {
            return withTimeoutOrNull(OPERATION_TIMEOUT_MS) { work.await() }
                ?: throw ApkSourceException("${source.name} did not finish $operation within ${OPERATION_TIMEOUT_MS / 1000}s")
        } catch (error: CancellationException) {
            throw error
        } catch (error: ApkSourceException) {
            throw error
        } catch (error: LinkageError) {
            throw ApkSourceException("${source.name} needs something the app does not provide: ${error.message ?: error.javaClass.simpleName}", error)
        } catch (error: StackOverflowError) {
            throw ApkSourceException("${source.name} overflowed the stack during $operation", error)
        } catch (error: Exception) {
            // "Open the source in WebView" is Aniyomi's way to send the person to the site; here that is the
            // site window, which the application offers for an error that names the page.
            val site = baseUrl
            if (site == null || error.message?.contains("WebView", ignoreCase = true) != true) throw error
            throw ApkSourceException(NetworkFailureLog.withPage(error.message!!, NetworkFailureLog.Page(0, site, 200, null)), error)
        } finally {
            work.cancel()
        }
    }

    private class CachedPages {
        val titles = mutableListOf<JSONObject>()
        var nextPage = 1
        var finished = false
    }

    companion object {
        private const val TAG = "ApkSource"
        const val SORT_POPULAR = "popular"
        const val SORT_LATEST = "latest"
        private const val MAX_PAGE_SIZE = 100
        private const val MAX_CACHED_QUERIES = 12
        private const val OPERATION_TIMEOUT_MS = 90_000L
        private const val RESOLVE_PARALLELISM = 4
        private const val SNIFF_TIMEOUT_MS = 8_000L
        // Related titles are an extra on the title's page; they never hold it up for longer than this.
        private const val RELATED_TIMEOUT_MS = 10_000L
        /** What the star line's number is: the MAL score, as the extension themes that write it label it. */
        private const val SCORE_LINE_SOURCE = "MAL"
        private val SCORE_LINE = Regex("[\u2605\u2606]{5}\\s+(\\d+(?:\\.\\d+)?)")
        private const val MAX_RELATED = 24
        /** The group of a title that lists its episodes directly. */
        const val EPISODES_GROUP = "episodes"
        /** How deep seasons within seasons are followed; a source that nests further is cut off there. */
        private const val SOURCE_THREAD_STACK_BYTES = 16L * 1024 * 1024
        private const val MAX_SEASON_DEPTH = 3
        private val MEDIA_EXTENSIONS = listOf(".mp4", ".m4v", ".mkv", ".webm", ".mov", ".avi", ".ts", ".flv")
        /**
         * Source calls run on threads with a deep stack: extensions parse whole pages recursively (jsoup,
         * kotlinx.serialization), which overflows the JVM's default 512 KB-1 MB on big catalog pages.
         */
        private val sourceThreads = java.util.concurrent.Executors.newCachedThreadPool { runnable ->
            Thread(null, runnable, "apk-source", SOURCE_THREAD_STACK_BYTES).apply { isDaemon = true }
        }.asCoroutineDispatcher()
        private val scope = CoroutineScope(SupervisorJob() + sourceThreads)

        private fun formatNumber(value: Double): String = if (value % 1.0 == 0.0) value.toLong().toString() else value.toString()

        /** Openings (and mixed ones) skip as openings, endings as endings; the rest stays unknown. Malformed ranges are dropped. */
        private fun toSegment(timestamp: TimeStamp): JSONObject? {
            val start = timestamp.start
            val end = timestamp.end
            if (!start.isFinite() || !end.isFinite() || start < 0.0 || end <= start) return null
            val type = when (timestamp.type) {
                ChapterType.Opening, ChapterType.MixedOp -> "OPENING"
                ChapterType.Ending -> "ENDING"
                ChapterType.Recap, ChapterType.Other -> "UNKNOWN"
            }
            return JSONObject().put("type", type).put("startMs", Math.round(start * 1000)).put("endMs", Math.round(end * 1000))
        }
    }
}
