package app.hibiki.apk

import android.app.Application
import android.util.Log
import eu.kanade.tachiyomi.animesource.model.FetchType
import eu.kanade.tachiyomi.animesource.model.SAnime
import eu.kanade.tachiyomi.animesource.model.SEpisode
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import org.json.JSONObject
import uy.kohesive.injekt.Injekt
import uy.kohesive.injekt.api.get
import java.io.File

/**
 * What one source said about its titles. The page knows a title by its address alone, but Aniyomi
 * hands a source back the whole title it gave before - its name, the memo (extensions-lib 17) and the
 * rest - and extensions count on it. Kept in a file, as a title from the library or the history is
 * opened after a restart without being listed first.
 *
 * Bounded: titles only seen in a list are forgotten before the ones that were opened.
 */
internal class ApkTitleMemory(private val file: File, private val capacity: Int = CAPACITY) {
    private class Entry(val anime: SAnime, val opened: Boolean)

    private val entries: LinkedHashMap<String, Entry> by lazy(::load)
    private var savePending = false

    /** A title to hand to the source: everything known about it, or just its address. Always a copy - sources fill in what they are given. */
    @Synchronized
    fun get(id: String): SAnime = entries[id]?.anime?.copy() ?: SAnime.create().apply {
        url = id
        title = id
    }

    fun thumbnail(id: String): String? = synchronized(this) { entries[id]?.anime?.thumbnail_url }

    /**
     * Adds what [anime] tells to what is known of [id]. Fields it leaves empty keep their value: many
     * sources build a fresh SAnime for the details and fill in the text only.
     */
    @Synchronized
    fun remember(id: String, anime: SAnime, opened: Boolean) {
        if (id.isBlank()) return
        val before = entries.remove(id)
        val known = before?.anime ?: SAnime.create().apply { url = id; title = id }
        // Third-party objects: a field never set (lateinit) or missing from an older class must not fail the call.
        fun <T> read(field: SAnime.() -> T): T? = runCatching { anime.field() }.getOrNull()
        fun text(field: SAnime.() -> String?): String? = read(field)?.takeIf(String::isNotBlank)
        text { thumbnail_url }?.let { known.thumbnail_url = it }
        // A list says less than the details already did (and no fetch type at all, as a rule).
        if (before?.opened == true && !opened) {
            entries[id] = before
            return scheduleSave()
        }
        text { title }?.let { known.title = it }
        text { artist }?.let { known.artist = it }
        text { author }?.let { known.author = it }
        text { description }?.let { known.description = it }
        text { genre }?.let { known.genre = it }
        text { background_url }?.let { known.background_url = it }
        read { status }?.takeIf { it != SAnime.UNKNOWN }?.let { known.status = it }
        read { season_number }?.takeIf { it >= 0 }?.let { known.season_number = it }
        read { fetch_type }?.let { known.fetch_type = it }
        read { update_strategy }?.let { known.update_strategy = it }
        read { memo }?.takeIf { it.isNotEmpty() }?.let { known.memo = it }
        known.initialized = opened || before?.opened == true
        entries[id] = Entry(known, known.initialized)
        while (entries.size > capacity) {
            entries.remove(entries.entries.firstOrNull { !it.value.opened }?.key ?: entries.keys.first())
        }
        scheduleSave()
    }

    // --- the file ---------------------------------------------------------------------------------

    /** A page of a catalogue is remembered title by title; it is written once. */
    private fun scheduleSave() {
        if (savePending) return
        savePending = true
        scope.launch {
            delay(SAVE_DELAY_MS)
            save()
        }
    }

    @Synchronized
    fun save() {
        savePending = false
        runCatching {
            val all = JSONObject()
            // JSONObject does not keep an order, so each entry carries its place.
            entries.entries.forEachIndexed { index, (id, entry) -> all.put(id, write(entry).put("order", index)) }
            file.parentFile?.mkdirs()
            val temporary = File(file.path + ".part")
            temporary.writeText(all.toString())
            if (!temporary.renameTo(file)) {
                file.delete()
                check(temporary.renameTo(file)) { "could not replace ${file.name}" }
            }
        }.onFailure { Log.w(TAG, "saving ${file.name} failed: ${it.message}") }
    }

    private fun load(): LinkedHashMap<String, Entry> {
        val out = LinkedHashMap<String, Entry>()
        if (!file.isFile) return out
        runCatching {
            val all = JSONObject(file.readText())
            all.keys().asSequence().toList().sortedBy { all.getJSONObject(it).optInt("order") }.forEach { out[it] = read(it, all.getJSONObject(it)) }
        }.onFailure { Log.w(TAG, "${file.name} is damaged, starting empty: ${it.message}") }
        return out
    }

    private fun write(entry: Entry) = JSONObject().apply {
        val anime = entry.anime
        put("title", anime.title)
        putOpt("artist", anime.artist)
        putOpt("author", anime.author)
        putOpt("description", anime.description)
        putOpt("genre", anime.genre)
        putOpt("thumbnail", anime.thumbnail_url)
        putOpt("background", anime.background_url)
        put("status", anime.status)
        put("season", anime.season_number)
        put("fetchType", anime.fetch_type.name)
        if (anime.memo.isNotEmpty()) put("memo", anime.memo.toString())
        put("opened", entry.opened)
    }

    private fun read(id: String, from: JSONObject): Entry {
        fun text(key: String) = from.optString(key, "").takeIf(String::isNotBlank)
        val opened = from.optBoolean("opened")
        return Entry(SAnime.create().apply {
            url = id
            title = text("title") ?: id
            artist = text("artist")
            author = text("author")
            description = text("description")
            genre = text("genre")
            thumbnail_url = text("thumbnail")
            background_url = text("background")
            status = from.optInt("status", SAnime.UNKNOWN)
            season_number = from.optDouble("season", -1.0)
            fetch_type = FetchType.entries.firstOrNull { it.name == from.optString("fetchType") } ?: FetchType.Episodes
            text("memo")?.let { saved -> runCatching { Json.parseToJsonElement(saved) as JsonObject }.getOrNull() }?.let { memo = it }
            initialized = opened
        }, opened)
    }

    companion object {
        private const val TAG = "ApkTitleMemory"
        private const val CAPACITY = 1_000
        private const val SAVE_DELAY_MS = 1_000L
        private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

        fun of(sourceId: String) = ApkTitleMemory(
            File(Injekt.get<Application>().filesDir, "apk-titles/${sourceId.filter(Char::isLetterOrDigit)}.json"),
        )
    }
}

/** A copy of an episode as the source gave it; what the source never set stays at its default. */
internal fun SEpisode.remembered(number: Double, name: String?): SEpisode {
    val from = this
    return SEpisode.create().apply {
        url = from.url
        this.name = name ?: ""
        episode_number = number.toFloat()
        runCatching { date_upload = from.date_upload }
        runCatching { scanlator = from.scanlator }
        runCatching { fillermark = from.fillermark }
        runCatching { summary = from.summary }
        runCatching { preview_url = from.preview_url }
        runCatching { memo = from.memo }
    }
}
