package app.hibiki.mpv

import fi.iki.elonen.NanoHTTPD
import okhttp3.OkHttpClient
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.ByteArrayInputStream
import java.io.File
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import kotlin.concurrent.thread

class MpvStreamServerTest {
    @get:Rule
    val folder = TemporaryFolder()

    private val segment = ByteArray(300_000) { (it * 31).toByte() }
    private val requests = CopyOnWriteArrayList<String>()
    private val refused = CopyOnWriteArrayList<String>()
    private val refusal = CountDownLatch(1)
    private var answer: (NanoHTTPD.IHTTPSession) -> NanoHTTPD.Response = { NanoHTTPD.newFixedLengthResponse("") }
    private val upstream = object : NanoHTTPD("127.0.0.1", 0) {
        override fun serve(session: IHTTPSession): Response {
            requests.add(session.uri + (session.headers["range"]?.let { " $it" } ?: "") + " " + session.headers["referer"])
            return answer(session)
        }
    }
    private lateinit var server: MpvStreamServer
    private lateinit var stream: String
    private fun origin(path: String) = "http://127.0.0.1:${upstream.listeningPort}$path"

    @Before
    fun start() {
        upstream.start()
        server = MpvStreamServer(OkHttpClient(), folder.newFolder("cache"), { mapOf("Referer" to "https://site.test/") },
            { url -> if (url.startsWith("https://localhost/")) File(url.removePrefix("https://localhost/")) else null },
            object : MpvStreamServer.Events {
                override fun onReceived(stream: String, url: String, bytes: Long, ms: Long, fromCache: Boolean) = Unit
                override fun onRefused(stream: String, url: String, status: Int, reason: String, playlist: Boolean) {
                    refused.add("$status ${url.substringAfterLast('/')}")
                    refusal.countDown()
                }
            }, longArrayOf(10, 10, 10))
        stream = server.open("session", 0)
    }

    @After
    fun stop() {
        server.shutdown()
        upstream.stop()
    }

    private fun get(address: String, range: String? = null): Pair<Int, ByteArray> {
        val connection = URL(address).openConnection() as HttpURLConnection
        if (range != null) connection.setRequestProperty("Range", range)
        return connection.responseCode to (if (connection.responseCode < 400) connection.inputStream.readBytes() else ByteArray(0))
    }

    private fun bytes(data: ByteArray, status: NanoHTTPD.Response.Status = NanoHTTPD.Response.Status.OK) =
        NanoHTTPD.newFixedLengthResponse(status, "video/mp2t", ByteArrayInputStream(data), data.size.toLong())

    /** The segment's address as mpv finds it in the playlist. */
    private fun segmentAddress(): String {
        val text = String(get(server.address(stream, origin("/old/list.m3u8"), true)).second)
        return text.lines().first { it.startsWith("http") }
    }

    private fun playlist() = NanoHTTPD.newFixedLengthResponse("#EXTM3U\n#EXTINF:6,\n1.ts\n#EXT-X-ENDLIST\n")

    @Test
    fun `a segment comes with the stream's headers, and from disk the second time`() {
        answer = { if (it.uri.endsWith(".m3u8")) playlist() else bytes(segment) }
        val address = segmentAddress()
        assertArrayEquals(segment, get(address, "bytes=0-").second)
        assertArrayEquals(segment, get(address, "bytes=0-").second)
        assertEquals(listOf("/old/list.m3u8 https://site.test/", "/old/1.ts https://site.test/"), requests.toList())
    }

    @Test
    fun `a download cut in the middle goes on from there`() {
        answer = {
            val range = it.headers["range"]
            when {
                it.uri.endsWith(".m3u8") -> playlist()
                range == null -> NanoHTTPD.newFixedLengthResponse(NanoHTTPD.Response.Status.OK, "video/mp2t", object : InputStream() {
                    var at = 0
                    override fun read(): Int = if (at < 100_000) segment[at++].toInt() and 0xff else throw java.io.IOException("cut")
                }, segment.size.toLong())
                else -> {
                    val from = range.removePrefix("bytes=").substringBefore('-').toInt()
                    bytes(segment.copyOfRange(from, segment.size), NanoHTTPD.Response.Status.PARTIAL_CONTENT)
                }
            }
        }
        assertArrayEquals(segment, get(segmentAddress()).second)
        assertTrue(requests.last().contains("bytes="))
    }

    @Test
    fun `a server that fails for a moment is asked again`() {
        val tries = AtomicInteger()
        answer = {
            if (it.uri.endsWith(".m3u8")) playlist()
            else if (tries.incrementAndGet() < 3) NanoHTTPD.newFixedLengthResponse(NanoHTTPD.Response.Status.INTERNAL_ERROR, "text/plain", "busy")
            else bytes(segment)
        }
        assertArrayEquals(segment, get(segmentAddress()).second)
        assertTrue(refused.isEmpty())
    }

    @Test
    fun `an expired link waits for a fresh one and goes on under it`() {
        answer = {
            if (it.uri.endsWith(".m3u8")) playlist()
            else if (it.uri.startsWith("/new/")) bytes(segment)
            else NanoHTTPD.newFixedLengthResponse(NanoHTTPD.Response.Status.FORBIDDEN, "text/plain", "expired")
        }
        val address = segmentAddress()
        thread {
            refusal.await(5, TimeUnit.SECONDS)
            server.renew(stream, origin("/old/list.m3u8"), origin("/new/list.m3u8"))
        }
        assertArrayEquals(segment, get(address).second)
        assertEquals(listOf("403 1.ts"), refused.toList())
    }

    @Test
    fun `closing the stream lets a waiting request go`() {
        answer = { NanoHTTPD.newFixedLengthResponse(NanoHTTPD.Response.Status.FORBIDDEN, "text/plain", "no") }
        thread {
            refusal.await(5, TimeUnit.SECONDS)
            server.close(stream)
        }
        assertEquals(502, get(server.address(stream, origin("/old/list.m3u8"), true)).first)
    }

    @Test
    fun `a file is read in ranges, a local one too, and nothing without the secret`() {
        val local = folder.newFile("episode.ts").apply { writeBytes(segment) }
        val page = "https://localhost/${local.path}"
        val (status, part) = get(server.address(stream, page, false), "bytes=1000-1999")
        assertEquals(206, status)
        assertArrayEquals(segment.copyOfRange(1000, 2000), part)
        val listed = "data:application/vnd.apple.mpegurl,%23EXTM3U%0A%23EXTINF%3A6%2C%0A" + java.net.URLEncoder.encode(page, "UTF-8")
        // One file behind a playlist is handed over as the file.
        assertArrayEquals(segment, get(server.address(stream, listed, true)).second)
        val address = server.address(stream, page, false)
        assertEquals(404, get(address.replace(Regex("(\\d+)/[^/]+/"), "$1/guess/")).first)
    }

    @Test
    fun `a seek loads its segments at once, and mpv's requests join them`() {
        val together = CountDownLatch(3)
        answer = { session ->
            if (session.uri.endsWith(".m3u8")) NanoHTTPD.newFixedLengthResponse("#EXTM3U\n" + (0 until 20).joinToString("") { "#EXTINF:6.0,\n$it.ts\n" } + "#EXT-X-ENDLIST\n")
            else {
                together.countDown()
                // Each is only answered once all three were asked for.
                if (together.await(5, TimeUnit.SECONDS)) bytes(segment) else NanoHTTPD.newFixedLengthResponse(NanoHTTPD.Response.Status.INTERNAL_ERROR, "text/plain", "")
            }
        }
        val text = String(get(server.address(stream, origin("/old/list.m3u8"), true)).second)
        val addresses = text.lines().filter { it.startsWith("http") }
        // From 51 s to 61 s: segments 8, 9 and 10.
        server.prepare(stream, 60.0)
        for (index in 8..10) assertArrayEquals(segment, get(addresses[index]).second)
        assertEquals(listOf("/old/10.ts", "/old/8.ts", "/old/9.ts"), requests.map { it.substringBefore(' ') }.filter { it.endsWith(".ts") }.sorted())
    }

    @Test
    fun `segments prepared ahead need no request later`() {
        answer = { if (it.uri.endsWith(".m3u8")) playlist() else bytes(segment) }
        assertEquals(segment.size.toLong(), server.preload("session", listOf(origin("/old/1.ts"))))
        assertArrayEquals(segment, get(segmentAddress()).second)
        assertEquals(1, requests.count { it.startsWith("/old/1.ts") })
    }
}
