package app.hibiki.mpv

import java.io.File
import java.security.MessageDigest

/**
 * Whole HLS segments kept on disk for a day: an episode opened again, sought back in or prepared ahead
 * (the next one) starts without loading them anew. The counterpart of the page's lib/videoCache.ts, which
 * mpv cannot reach.
 */
internal class SegmentCache(private val directory: File, private val limitBytes: Long = 200L * 1024 * 1024) {
    companion object {
        const val OBJECT_LIMIT_BYTES = 32L * 1024 * 1024
        private const val MAX_AGE_MS = 24L * 60 * 60 * 1000
    }

    init {
        directory.mkdirs()
        // Left by a download the app was closed in the middle of.
        directory.listFiles { file -> file.name.endsWith(".part") }?.forEach { it.delete() }
    }

    /** Without the server's name: the same segment comes from whichever edge host answers. */
    private fun fileOf(url: String): File {
        val path = url.substringAfter("://").substringAfter('/', "")
        val digest = MessageDigest.getInstance("SHA-256").digest(path.toByteArray())
        return File(directory, digest.joinToString("") { "%02x".format(it) })
    }

    fun get(url: String): File? {
        val file = fileOf(url)
        if (!file.isFile || file.length() == 0L) return null
        if (System.currentTimeMillis() - file.lastModified() > MAX_AGE_MS) {
            file.delete()
            return null
        }
        return file
    }

    fun newPart(): File = File.createTempFile("segment", ".part", directory)

    fun commit(part: File, url: String) {
        val target = fileOf(url)
        if (!part.renameTo(target)) part.delete()
        trim()
    }

    fun size(): Long = directory.listFiles()?.sumOf { it.length() } ?: 0L

    fun clear() {
        directory.listFiles()?.forEach { it.delete() }
    }

    @Synchronized
    private fun trim() {
        val files = directory.listFiles { file -> !file.name.endsWith(".part") }?.map { Triple(it, it.lastModified(), it.length()) } ?: return
        var used = files.sumOf { it.third }
        for ((file, _, length) in files.sortedBy { it.second }) {
            if (used <= limitBytes) return
            if (file.delete()) used -= length
        }
    }
}
