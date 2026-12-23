package app.hibiki.mpv

import java.net.URI

/**
 * What the loopback server (MpvStreamServer) does to an HLS playlist before mpv reads it: every address
 * becomes one of the server's own, and of a master playlist's renditions only the one to play is left -
 * mpv never changes it by itself, and would otherwise read the playlist of each before it starts.
 */
internal object Playlists {
    enum class Kind { PLAYLIST, SEGMENT }

    private val uriAttribute = Regex("URI=\"([^\"]*)\"")

    fun isPlaylist(text: String): Boolean = text.trimStart('\uFEFF', ' ', '\r', '\n', '\t').startsWith("#EXTM3U")

    /** @param maxHeight the tallest rendition wanted, 0 for no limit */
    fun rewrite(text: String, base: String, maxHeight: Int, address: (String, Kind) -> String): String {
        val lines = text.trimStart('\uFEFF').split('\n').map { it.trim() }
        val master = lines.any { it.startsWith("#EXT-X-STREAM-INF") }
        val kept = if (master) keepOneVariant(lines, maxHeight) else lines
        return kept.joinToString("\n") { line ->
            when {
                line.isEmpty() -> line
                !line.startsWith("#") -> address(absolute(base, line), if (master) Kind.PLAYLIST else Kind.SEGMENT)
                line.contains("URI=\"") -> uriAttribute.replace(line) { match ->
                    val uri = match.groupValues[1]
                    // A key of a DRM scheme (skd://...) is not an address to load.
                    val target = absolute(base, uri)
                    if (!target.startsWith("http:") && !target.startsWith("https:")) return@replace match.value
                    val kind = if (line.startsWith("#EXT-X-MEDIA:")) Kind.PLAYLIST else Kind.SEGMENT
                    "URI=\"${address(target, kind)}\""
                }
                else -> line
            }
        }
    }

    class Segment(val url: String, val start: Double, val end: Double)

    /** The segments of a media playlist in time; none of a master, nor where they are parts of one file. */
    fun segments(text: String, base: String): List<Segment> {
        if (text.contains("#EXT-X-STREAM-INF") || text.contains("#EXT-X-BYTERANGE")) return emptyList()
        val segments = ArrayList<Segment>()
        var time = 0.0
        var length = 0.0
        for (line in text.lineSequence().map { it.trim() }) {
            if (line.startsWith("#EXTINF:")) length = line.substring(8).substringBefore(',').toDoubleOrNull() ?: 0.0
            else if (line.isNotEmpty() && !line.startsWith("#")) {
                segments.add(Segment(absolute(base, line), time, time + length))
                time += length
                length = 0.0
            }
        }
        return segments
    }

    /** The one file a playlist consists of, when that file plays without it. */
    fun onlyFile(text: String): String? {
        if (listOf("#EXT-X-KEY", "#EXT-X-MAP", "#EXT-X-MEDIA", "#EXT-X-STREAM-INF").any { text.contains(it) }) return null
        return text.lineSequence().map { it.trim() }.filter { it.isNotEmpty() && !it.startsWith("#") }.distinct().singleOrNull()
            ?.takeIf { it.startsWith("https:") || it.startsWith("http:") }
    }

    private class Variant(val info: String, val uri: String) {
        val height = attribute(info, "RESOLUTION")?.substringAfter('x', "")?.toIntOrNull() ?: 0
        val bandwidth = attribute(info, "BANDWIDTH")?.toLongOrNull() ?: 0L
        val codecs = attribute(info, "CODECS").orEmpty()
        // HEVC over H.264 at the same height: every phone this runs on decodes it, for fewer bytes.
        // AV1 and the rest last - not every phone has the hardware for them.
        val codecRank = when {
            Regex("hvc1|hev1").containsMatchIn(codecs) -> 2
            codecs.isEmpty() || codecs.contains("avc") -> 1
            else -> 0
        }
        val soundOnly = height == 0 && codecs.isNotEmpty() && !Regex("avc|hvc1|hev1|av01|vp0?9").containsMatchIn(codecs)
    }

    private fun keepOneVariant(lines: List<String>, maxHeight: Int): List<String> {
        val variants = ArrayList<Variant>()
        val rest = ArrayList<String>()
        var info: String? = null
        for (line in lines) {
            when {
                line.startsWith("#EXT-X-STREAM-INF") -> info = line
                line.startsWith("#EXT-X-I-FRAME-STREAM-INF") -> Unit
                line.isNotEmpty() && !line.startsWith("#") && info != null -> {
                    variants.add(Variant(info, line))
                    info = null
                }
                else -> rest.add(line)
            }
        }
        val pictures = variants.filterNot { it.soundOnly }.ifEmpty { variants }
        val byQuality = compareBy<Variant>({ it.height }, { it.codecRank }, { it.bandwidth })
        val allowed = pictures.filter { maxHeight <= 0 || it.height in 1..maxHeight }
        // Every one taller than the limit: the lowest, as with separate quality links.
        val pick = allowed.maxWithOrNull(byQuality)
            ?: (if (maxHeight > 0) pictures.minWithOrNull(byQuality) else pictures.maxWithOrNull(byQuality))
            ?: return lines
        val sound = attribute(pick.info, "AUDIO")
        val header = rest.filter { line ->
            if (!line.startsWith("#EXT-X-MEDIA:")) return@filter true
            // Subtitles are the app's own; another group's sound belongs to a rendition that is gone.
            line.contains("TYPE=AUDIO") && attribute(line, "GROUP-ID") == sound
        }
        return header + listOf(pick.info, pick.uri, "")
    }

    private fun attribute(line: String, name: String): String? =
        Regex("(?:^|[:,])$name=(?:\"([^\"]*)\"|([^,]*))").find(line)?.let { it.groupValues[1].ifEmpty { it.groupValues[2] } }

    /** [target] against [base], also when it holds what java.net.URI does not take (spaces, brackets). */
    fun absolute(base: String, target: String): String {
        if (Regex("^[a-zA-Z][a-zA-Z0-9+.-]*:").containsMatchIn(target)) return target
        if (target.startsWith("//")) return base.substringBefore(':') + ":" + target
        val origin = Regex("^[a-zA-Z][a-zA-Z0-9+.-]*://[^/?#]*").find(base)?.value ?: return target
        if (target.startsWith("/")) return origin + target
        val path = base.substringBefore('#').substringBefore('?')
        if (target.startsWith("?")) return path + target
        val directory = if (path.length > origin.length) path.substring(0, path.lastIndexOf('/') + 1) else "$origin/"
        val joined = directory + target
        return if (joined.contains("/./") || joined.contains("/../")) runCatching { URI(joined).normalize().toString() }.getOrDefault(joined) else joined
    }
}
