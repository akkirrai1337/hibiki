package app.hibiki.mpv

import java.io.File
import java.io.RandomAccessFile
import java.util.Locale

/**
 * A downloaded fMP4 episode is its init segment and one file of all the fragments, played by a playlist
 * with that file as its only segment - in which ffmpeg finds a place only by reading up to it. The
 * fragments are found again by their headers and listed as byte ranges, so that it can go straight there.
 */
internal object Fragments {
    private const val MOOV = 0x6d6f6f76
    private const val TRAK = 0x7472616b
    private const val MDIA = 0x6d646961
    private const val MDHD = 0x6d646864
    private const val TKHD = 0x746b6864
    private const val MOOF = 0x6d6f6f66
    private const val MDAT = 0x6d646174
    private const val TRAF = 0x74726166
    private const val TFHD = 0x74666864
    private const val TFDT = 0x74666474
    /** A piece of the list is made of fragments up to this long. */
    private const val PIECE_SECONDS = 4.0
    private const val MOST_BOXES = 200_000

    private class Box(val type: Int, val body: Long, val end: Long)

    /** [playlist] with its one segment listed in pieces, or null when it is not of that kind. */
    fun expand(playlist: String, fileOf: (String) -> File?): String? {
        val lines = playlist.lines().map { it.trim() }.filter { it.isNotEmpty() }
        val media = lines.filter { !it.startsWith("#") }.singleOrNull() ?: return null
        val map = lines.singleOrNull { it.startsWith("#EXT-X-MAP:") && !it.contains("BYTERANGE") } ?: return null
        val init = fileOf(Regex("URI=\"([^\"]*)\"").find(map)?.groupValues?.get(1) ?: return null) ?: return null
        val file = fileOf(media) ?: return null
        val total = lines.firstOrNull { it.startsWith("#EXTINF:") }?.substring(8)?.substringBefore(',')?.toDoubleOrNull() ?: return null
        val scales = RandomAccessFile(init, "r").use(::timescales)
        val pieces = RandomAccessFile(file, "r").use { pieces(it, scales) }
        if (pieces.size < 2) return null
        val text = StringBuilder("#EXTM3U\n#EXT-X-VERSION:7\n#EXT-X-TARGETDURATION:${total.toInt() + 1}\n#EXT-X-PLAYLIST-TYPE:VOD\n$map\n")
        val length = file.length()
        for ((index, piece) in pieces.withIndex()) {
            val next = pieces.getOrNull(index + 1)
            val seconds = maxOf(0.001, (next?.second ?: maxOf(total + pieces[0].second, piece.second)) - piece.second)
            text.append(String.format(Locale.ROOT, "#EXTINF:%.5f,\n", seconds))
            text.append("#EXT-X-BYTERANGE:${(next?.first ?: length) - piece.first}@${piece.first}\n$media\n")
        }
        return text.append("#EXT-X-ENDLIST\n").toString()
    }

    private fun boxes(file: RandomAccessFile, from: Long, to: Long): Sequence<Box> = sequence {
        var at = from
        var count = 0
        while (at + 8 <= to && count++ < MOST_BOXES) {
            file.seek(at)
            var size = file.readInt().toLong() and 0xffffffffL
            val type = file.readInt()
            var header = 8
            if (size == 1L) {
                size = file.readLong()
                header = 16
            }
            val end = if (size == 0L) to else at + size
            if (end < at + header || end > to) return@sequence
            yield(Box(type, at + header, end))
            at = end
        }
    }

    private fun child(file: RandomAccessFile, parent: Box, type: Int): Box? = boxes(file, parent.body, parent.end).firstOrNull { it.type == type }

    /** Units of time per second of each track. */
    private fun timescales(file: RandomAccessFile): Map<Int, Long> {
        val moov = boxes(file, 0, file.length()).firstOrNull { it.type == MOOV } ?: return emptyMap()
        val scales = HashMap<Int, Long>()
        for (track in boxes(file, moov.body, moov.end).filter { it.type == TRAK }.toList()) {
            val head = child(file, track, TKHD) ?: continue
            val media = child(file, track, MDIA)?.let { child(file, it, MDHD) } ?: continue
            file.seek(head.body)
            val wideHead = file.readByte().toInt() == 1
            file.seek(head.body + if (wideHead) 20 else 12)
            val id = file.readInt()
            file.seek(media.body)
            val wideMedia = file.readByte().toInt() == 1
            file.seek(media.body + if (wideMedia) 20 else 12)
            scales[id] = file.readInt().toLong() and 0xffffffffL
        }
        return scales
    }

    /** Where each piece begins: byte and second. The track that begins the file sets the time. */
    private fun pieces(file: RandomAccessFile, scales: Map<Int, Long>): List<Pair<Long, Double>> {
        val pieces = ArrayList<Pair<Long, Double>>()
        var clock = 0
        // What comes before a moof (styp, sidx) belongs to it.
        var begins = 0L
        for (box in boxes(file, 0, file.length())) {
            if (box.type == MDAT) begins = box.end
            if (box.type != MOOF) continue
            for (part in boxes(file, box.body, box.end).filter { it.type == TRAF }.toList()) {
                val head = child(file, part, TFHD) ?: continue
                val time = child(file, part, TFDT) ?: continue
                file.seek(head.body + 4)
                val track = file.readInt()
                if (clock == 0) clock = track
                val scale = scales[track] ?: continue
                if (track != clock || scale == 0L) continue
                file.seek(time.body)
                val wide = file.readByte().toInt() == 1
                file.seek(time.body + 4)
                val seconds = (if (wide) file.readLong() else file.readInt().toLong() and 0xffffffffL).toDouble() / scale
                val last = pieces.lastOrNull()
                // Times that run backwards are not one timeline: left as it was.
                if (last != null && seconds < last.second) return emptyList()
                if (last == null || seconds - last.second >= PIECE_SECONDS) pieces.add(begins to seconds)
                break
            }
        }
        return pieces
    }
}
