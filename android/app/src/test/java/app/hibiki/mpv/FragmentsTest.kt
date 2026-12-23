package app.hibiki.mpv

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.nio.ByteBuffer

class FragmentsTest {
    @get:Rule
    val folder = TemporaryFolder()

    private fun box(type: String, vararg parts: ByteArray): ByteArray {
        val size = 8 + parts.sumOf { it.size }
        return ByteBuffer.allocate(size).putInt(size).put(type.toByteArray()).also { out -> parts.forEach { out.put(it) } }.array()
    }
    private fun ints(vararg values: Int) = ByteBuffer.allocate(values.size * 4).also { out -> values.forEach { out.putInt(it) } }.array()

    private val init = box("ftyp", ints(0)) + box("moov", box("trak", box("tkhd", ints(0, 0, 0, 1)), box("mdia", box("mdhd", ints(0, 0, 0, 1000)))))
    private fun fragment(ms: Int, bytes: Int) =
        box("styp", ints(0)) + box("moof", box("mfhd", ints(0, 1)), box("traf", box("tfhd", ints(0, 1)), box("tfdt", ints(0, ms)))) + box("mdat", ByteArray(bytes))

    private val list = "#EXTM3U\n#EXT-X-VERSION:6\n#EXT-X-MAP:URI=\"https://localhost/init\"\n#EXTINF:12,\nhttps://localhost/media\n#EXT-X-ENDLIST\n"

    private fun expand(media: ByteArray, text: String = list): String? {
        val files = mapOf("https://localhost/init" to init, "https://localhost/media" to media)
            .mapValues { (name, data) -> File(folder.root, name.substringAfterLast('/')).apply { writeBytes(data) } }
        return Fragments.expand(text) { files[it] }
    }

    @Test
    fun `lists the fragments as pieces of the file, short ones together`() {
        val parts = listOf(fragment(0, 100), fragment(2000, 50), fragment(5000, 70), fragment(10_000, 30))
        val text = expand(parts.reduce { a, b -> a + b })!!
        val sizes = parts.map { it.size }
        assertEquals(listOf("5.00000,", "5.00000,", "2.00000,"), text.lines().filter { it.startsWith("#EXTINF:") }.map { it.substring(8) })
        assertEquals(
            listOf("${sizes[0] + sizes[1]}@0", "${sizes[2]}@${sizes[0] + sizes[1]}", "${sizes[3]}@${sizes[0] + sizes[1] + sizes[2]}"),
            text.lines().filter { it.startsWith("#EXT-X-BYTERANGE:") }.map { it.substring(17) },
        )
    }

    @Test
    fun `leaves alone what it does not understand`() {
        assertNull(expand(ByteArray(500) { 7 }))
        assertNull(expand(fragment(5000, 10) + fragment(0, 10)))
        assertNull(expand(fragment(0, 10) + fragment(5000, 10), list.replace(Regex("#EXT-X-MAP.*\n"), "")))
    }
}
