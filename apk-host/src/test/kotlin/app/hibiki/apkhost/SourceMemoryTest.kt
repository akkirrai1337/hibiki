package app.hibiki.apkhost

import androidx.preference.MultiSelectListPreference
import androidx.preference.PreferenceScreen
import app.hibiki.apk.ApkPreferences
import app.hibiki.apk.ApkSourceAdapter
import app.hibiki.apk.ApkTitleMemory
import app.hibiki.apk.InstalledApkExtension
import eu.kanade.tachiyomi.animesource.AnimeCatalogueSource
import eu.kanade.tachiyomi.animesource.ConfigurableAnimeSource
import eu.kanade.tachiyomi.animesource.model.AnimeFilterList
import eu.kanade.tachiyomi.animesource.model.AnimesPage
import eu.kanade.tachiyomi.animesource.model.SAnime
import eu.kanade.tachiyomi.animesource.model.SEpisode
import eu.kanade.tachiyomi.animesource.model.Video
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import org.json.JSONObject
import rx.Observable
import java.io.File
import java.nio.file.Files
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/** A source gets back what it gave: the title's own fields for its details and episodes, the episode's for its videos. */
class SourceMemoryTest {
    private val host = ApkHost(Files.createTempDirectory("apk-host-memory").toFile())

    private fun memo(value: String) = JsonObject(mapOf("key" to JsonPrimitive(value)))

    private inner class FakeSource(override val id: Long) : AnimeCatalogueSource, ConfigurableAnimeSource {
        override val name = "Fake"
        override val lang = "en"
        override val supportsLatest = false
        val asked = mutableListOf<SAnime>()
        var askedEpisode: SEpisode? = null
        var refuse = false

        override suspend fun getPopularAnime(page: Int) = AnimesPage(listOf(SAnime.create().apply {
            url = "/a"; title = "Alpha"; thumbnail_url = "https://x.test/a.jpg"; memo = memo("title")
        }), false)
        override fun getFilterList() = AnimeFilterList()
        override suspend fun getAnimeDetails(anime: SAnime): SAnime {
            asked += anime.copy()
            // A fresh object with the text only, as many sources do.
            return SAnime.create().apply { description = "Story"; initialized = true }
        }
        override suspend fun getEpisodeList(anime: SAnime): List<SEpisode> {
            asked += anime.copy()
            return listOf(SEpisode.create().apply {
                url = "/a/1"; name = "First"; episode_number = 1f; scanlator = "Team"; date_upload = 5; memo = memo("episode")
            })
        }
        override suspend fun getVideoList(episode: SEpisode): List<Video> {
            askedEpisode = episode
            return listOf(Video(videoUrl = "https://x.test/v.m3u8", videoTitle = "720p"))
        }
        override fun fetchPopularAnime(page: Int): Observable<AnimesPage> = throw UnsupportedOperationException()
        override fun fetchSearchAnime(page: Int, query: String, filters: AnimeFilterList): Observable<AnimesPage> = throw UnsupportedOperationException()
        override fun fetchLatestUpdates(page: Int): Observable<AnimesPage> = throw UnsupportedOperationException()

        override fun setupPreferenceScreen(screen: PreferenceScreen) {
            screen.addPreference(MultiSelectListPreference(screen.context).apply {
                key = "hosters"
                title = "Hosters"
                setEntries(arrayOf("One", "Two", "Three"))
                setEntryValues(arrayOf("1", "2", "3"))
                setDefaultValue(setOf("3", "1"))
                setOnPreferenceChangeListener { _, value ->
                    @Suppress("UNCHECKED_CAST")
                    (value as Set<String>).isNotEmpty() && !refuse
                }
            })
        }
    }

    private fun adapter(source: FakeSource) =
        ApkSourceAdapter(InstalledApkExtension("x.fake", "Fake", "14.1", 1, 14, null, false, null, true, File("x"), null), source)

    @Test
    fun `details episodes and videos are asked for with what the source gave`() = runBlocking<Unit> {
        val source = FakeSource(901)
        val adapter = adapter(source)
        adapter.search(JSONObject().put("limit", 5))
        val title = adapter.getById("/a")
        assertEquals("Story", title.getString("description"))
        adapter.playbackGroups("/a")
        adapter.playerLinks("/a", "/a/1")

        assertEquals(2, source.asked.size)
        for (asked in source.asked) {
            assertEquals("/a", asked.url)
            assertEquals("Alpha", asked.title)
            assertEquals("https://x.test/a.jpg", asked.thumbnail_url)
            assertEquals(memo("title"), asked.memo)
        }
        assertEquals("Story", source.asked.last().description)
        val episode = source.askedEpisode!!
        assertEquals("First", episode.name)
        assertEquals(1f, episode.episode_number)
        assertEquals("Team", episode.scanlator)
        assertEquals(5, episode.date_upload)
        assertEquals(memo("episode"), episode.memo)
    }

    @Test
    fun `a title never listed is still asked for by its address`() = runBlocking<Unit> {
        val source = FakeSource(902)
        adapter(source).playerLinks("/unknown", "/a/1")
        assertEquals("/unknown", source.asked.first().url)
        assertEquals("/unknown", source.asked.first().title)
        // The list was read for it, so the episode is whole.
        assertEquals(memo("episode"), source.askedEpisode!!.memo)
    }

    @Test
    fun `titles are known after a restart, and a damaged file starts empty`() {
        val file = Files.createTempDirectory("titles").resolve("t.json").toFile()
        ApkTitleMemory(file).apply {
            remember("/a", SAnime.create().apply { url = "/a"; title = "Alpha"; author = "Who"; memo = memo("title") }, opened = true)
            // A poorer listing later does not take anything away.
            remember("/a", SAnime.create().apply { url = "/a"; title = "Alph…"; thumbnail_url = "https://x.test/b.jpg" }, opened = false)
            save()
            save()
        }
        val again = ApkTitleMemory(file).get("/a")
        assertEquals("Alpha", again.title)
        assertEquals("Who", again.author)
        assertEquals("https://x.test/b.jpg", again.thumbnail_url)
        assertEquals(memo("title"), again.memo)
        assertTrue(again.initialized)

        file.writeText("{broken")
        assertEquals("/a", ApkTitleMemory(file).get("/a").title)
    }

    @Test
    fun `titles only listed are forgotten before opened ones`() {
        val memory = ApkTitleMemory(Files.createTempDirectory("titles").resolve("t.json").toFile(), capacity = 2)
        fun anime(id: String) = SAnime.create().apply { url = id; title = "T$id" }
        memory.remember("/1", anime("/1"), opened = true)
        memory.remember("/2", anime("/2"), opened = false)
        memory.remember("/3", anime("/3"), opened = false)
        assertEquals("T/1", memory.get("/1").title)
        assertEquals("/2", memory.get("/2").title)
        assertEquals("T/3", memory.get("/3").title)
    }

    @Test
    fun `a choice of several is shown, stored and can be refused by the source`() {
        val source = FakeSource(903)
        val adapter = adapter(source)
        val row = ApkPreferences.describe(host.application, adapter).getJSONObject(0)
        assertEquals("MULTI_SELECT", row.getString("type"))
        assertEquals(3, row.getJSONArray("options").length())
        assertEquals("""["1","3"]""", row.getString("default"))

        fun stored() = ApkPreferences.values(host.application, adapter).getString("hosters")
        ApkPreferences.write(host.application, adapter, "hosters", """["2","3","gone"]""")
        assertEquals("""["2","3"]""", stored())
        assertEquals<Set<String>?>(setOf("2", "3"), source.getSourcePreferences().getStringSet("hosters", null))
        source.refuse = true
        ApkPreferences.write(host.application, adapter, "hosters", """["1"]""")
        assertEquals("""["2","3"]""", stored())
    }
}
