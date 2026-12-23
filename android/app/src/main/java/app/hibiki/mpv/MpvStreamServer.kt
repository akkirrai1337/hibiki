package app.hibiki.mpv

import okhttp3.Call
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.io.RandomAccessFile
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.URLDecoder
import java.net.URLEncoder
import java.util.Base64
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors

/**
 * mpv's way to the network: a server on 127.0.0.1 that fetches every playlist, segment and file of a
 * stream with the app's own client - its headers, its proxy, its certificate checks - as StreamProxy does
 * for the page. mpv's own networking knows none of those.
 *
 * It is also where a stream is kept alive. Asked for a segment that does not come, ffmpeg goes on to the
 * next one, and a dead link turns into a race to the end of the episode. So a request is not given up on
 * here: a broken download goes on from where it stopped, a server that does not answer is tried again, and
 * one that refuses is reported ([Events.onRefused]) while the request waits for a renewed link ([renew]) or
 * for the stream to be closed.
 *
 * Each address carries a secret, so other apps on the phone cannot use the port.
 */
class MpvStreamServer(
    private val client: OkHttpClient,
    cacheDirectory: File,
    private val headersOf: (String) -> Map<String, String>?,
    /** The local file an address of the app's own page stands for, or null. */
    private val localFile: (String) -> File?,
    private val events: Events,
    private val retryDelaysMs: LongArray = longArrayOf(500, 1_000, 2_000, 4_000, 8_000),
) {
    interface Events {
        /** [bytes] of the stream arrived over [ms]; `ms` is 0 where the time says nothing of the line. */
        fun onReceived(stream: String, url: String, bytes: Long, ms: Long, fromCache: Boolean)
        /** A request the server refused ([status]) or that never got through (0). It waits until [renew] or [close]. */
        fun onRefused(stream: String, url: String, status: Int, reason: String, playlist: Boolean)
    }

    private class Stream(val id: String, val session: String, val maxHeight: Int, val start: Double) {
        /** The segments of each media playlist, with the time each begins at. */
        val timelines = ConcurrentHashMap<String, List<Playlists.Segment>>()
        val preparing = ConcurrentHashMap<String, Preparation>()
        @Volatile var closed = false
        @Volatile var from: String? = null
        @Volatile var to: String? = null
        @Volatile var renewals = 0
        /** Directory of the first playlist as it was answered, after redirects: what its segments lie under. */
        @Volatile var landed: String? = null
        val lock = Object()
        val inline = ConcurrentHashMap<String, String>()

        fun rewrite(url: String): String {
            val target = to ?: return url
            val first = from
            val second = landed
            return when {
                first != null && url.startsWith(first) -> target + url.substring(first.length)
                second != null && url.startsWith(second) -> target + url.substring(second.length)
                else -> url
            }
        }
    }

    private val cache = SegmentCache(cacheDirectory)
    private val secret = UUID.randomUUID().toString()
    private val streams = ConcurrentHashMap<String, Stream>()
    private val workers = Executors.newCachedThreadPool { task -> Thread(task, "mpv-stream").apply { isDaemon = true } }
    private val socket = ServerSocket(0, 16, InetAddress.getByName("127.0.0.1"))

    init {
        Thread({
            while (!socket.isClosed) {
                val connection = try { socket.accept() } catch (_: IOException) { continue }
                workers.execute { serve(connection) }
            }
        }, "mpv-server").apply { isDaemon = true }.start()
    }

    /** Opens a stream of the page's playback session [session]; its addresses work until [close]. */
    fun open(session: String, maxHeight: Int, start: Double = 0.0): String {
        val id = UUID.randomUUID().toString()
        streams[id] = Stream(id, session, maxHeight, start)
        return id
    }

    /** The address mpv is given for [url]; a playlist written into a data: address is served from memory. */
    fun address(stream: String, url: String, playlist: Boolean): String {
        if (!url.startsWith("data:")) return address(stream, url, if (playlist) PLAYLIST else FILE)
        val text = decodeData(url)
        // A downloaded episode is one file behind a playlist of a single segment. Within a segment ffmpeg
        // only finds a place by reading up to it, in a file it goes straight there.
        Playlists.onlyFile(text)?.let { return address(stream, it, FILE) }
        val key = "inline:" + UUID.randomUUID()
        streams[stream]?.inline?.put(key, runCatching { Fragments.expand(text, localFile) }.getOrNull() ?: text)
        return address(stream, key, PLAYLIST)
    }

    private fun address(stream: String, url: String, name: String): String {
        return "http://127.0.0.1:${socket.localPort}/$secret/$stream/$name?u=${URLEncoder.encode(url, "UTF-8")}"
    }

    /** From now on what lay under [original]'s directory is asked for under [fresh]'s; waiting requests go on. */
    fun renew(stream: String, original: String, fresh: String) {
        val state = streams[stream] ?: return
        synchronized(state.lock) {
            state.from = directoryOf(original)
            state.to = directoryOf(fresh)
            state.renewals++
            state.lock.notifyAll()
        }
    }

    fun close(stream: String) {
        val state = streams.remove(stream) ?: return
        synchronized(state.lock) {
            state.closed = true
            state.lock.notifyAll()
        }
        state.preparing.values.forEach { it.cancel() }
    }

    /** A segment being loaded ahead of mpv's request for it, which waits for it. */
    private class Preparation {
        val done = CountDownLatch(1)
        @Volatile private var call: Call? = null
        @Volatile private var cancelled = false

        fun started(started: Call) {
            call = started
            if (cancelled) started.cancel()
        }

        fun cancel() {
            cancelled = true
            call?.cancel()
        }
    }

    /**
     * mpv is about to read from a little before [seconds]: all the segments up to there are loaded at once,
     * where it would ask for one after the other and wait for each. Those of an earlier place are dropped.
     */
    fun prepare(stream: String, seconds: Double) {
        val state = streams[stream] ?: return
        val wanted = state.timelines.values.flatMap { segments ->
            segments.filter { it.end > seconds - MpvPlayer.EARLY_SECONDS && it.start <= seconds + 1 }.take(PREPARE_AT_MOST)
        }.map { it.url }.toSet()
        for ((url, preparation) in state.preparing) if (url !in wanted) preparation.cancel()
        for (url in wanted) {
            if (cache.get(url) != null || !url.startsWith("http") || localFile(url) != null) continue
            val preparation = Preparation()
            if (state.preparing.putIfAbsent(url, preparation) != null) continue
            workers.execute {
                try {
                    val loaded = store(state.session, url, state.rewrite(url)) { preparation.started(it) }
                    events.onReceived(state.id, url, loaded, 0, false)
                } catch (_: Exception) {
                    // mpv's own request follows, with all the patience there is.
                } finally {
                    state.preparing.remove(url, preparation)
                    preparation.done.countDown()
                }
            }
        }
    }

    fun shutdown() {
        streams.keys.toList().forEach { close(it) }
        runCatching { socket.close() }
        workers.shutdownNow()
    }

    fun cacheSize(): Long = cache.size()

    fun clearCache() = cache.clear()

    /** Puts [urls] into the cache for an episode about to be opened; the bytes that took. */
    fun preload(session: String, urls: List<String>): Long {
        var loaded = 0L
        for (url in urls) {
            if (cache.get(url) != null) continue
            loaded += store(session, url, url) {}
        }
        return loaded
    }

    /** Loads [from] into the cache as [url]; its size. */
    private fun store(session: String, url: String, from: String, started: (Call) -> Unit): Long {
        val part = cache.newPart()
        try {
            return fetch(session, from, null, started = started).use { response ->
                if (response.code != 200) throw IOException("HTTP ${response.code}")
                val copied = part.outputStream().use { copyCapped(response.body.byteStream(), it) }
                val expected = response.body.contentLength()
                if (expected >= 0 && expected != copied) throw IOException("cut short")
                cache.commit(part, url)
                copied
            }
        } finally {
            part.delete()
        }
    }

    private fun copyCapped(input: InputStream, output: OutputStream): Long {
        val buffer = ByteArray(BUFFER)
        var total = 0L
        while (true) {
            val read = input.read(buffer)
            if (read < 0) return total
            total += read
            if (total > SegmentCache.OBJECT_LIMIT_BYTES) throw IOException("too large")
            output.write(buffer, 0, read)
        }
    }

    // --- the connection mpv holds ---

    private class Incoming(val path: String, val range: String?, val head: Boolean, val keepAlive: Boolean)

    private fun serve(connection: Socket) {
        connection.use {
            try {
                it.tcpNoDelay = true
                val input = BufferedInputStream(it.getInputStream())
                val output = BufferedOutputStream(it.getOutputStream(), BUFFER)
                while (true) {
                    val request = readRequest(input) ?: return
                    if (!answer(request, output) || !request.keepAlive) return
                }
            } catch (_: IOException) {
                // mpv closed it: a seek, another stream, or the end.
            } catch (_: InterruptedException) {
                // The server is being shut down.
            }
        }
    }

    private fun readLine(input: InputStream): String? {
        val line = StringBuilder()
        while (true) {
            val byte = input.read()
            if (byte < 0) return if (line.isEmpty()) null else line.toString()
            if (byte == '\n'.code) return line.toString().trimEnd('\r')
            if (line.length > MAX_LINE) throw IOException("request too long")
            line.append(byte.toChar())
        }
    }

    private fun readRequest(input: InputStream): Incoming? {
        val first = readLine(input) ?: return null
        val parts = first.split(' ')
        var range: String? = null
        var keepAlive = parts.getOrNull(2) != "HTTP/1.0"
        while (true) {
            val header = readLine(input) ?: return null
            if (header.isEmpty()) break
            val value = header.substringAfter(':', "").trim()
            when (header.substringBefore(':').lowercase()) {
                "range" -> range = value
                "connection" -> keepAlive = !value.equals("close", ignoreCase = true)
            }
        }
        if (parts.size < 2 || (parts[0] != "GET" && parts[0] != "HEAD")) return null
        return Incoming(parts[1], range, parts[0] == "HEAD", keepAlive)
    }

    /** False when the connection can't be used again. */
    private fun answer(request: Incoming, output: OutputStream): Boolean {
        val path = request.path.substringBefore('?').split('/')
        val stream = if (path.size == 4 && path[1] == secret) streams[path[2]] else null
        val url = request.path.substringAfter("?u=", "").let { if (it.isEmpty()) null else URLDecoder.decode(it, "UTF-8") }
        if (stream == null || url == null) return error(output, 404)
        if (path[3].endsWith(".m3u8")) return playlist(stream, url, output)
        val file = localFile(url)
        if (file != null) return file(file, request, output)
        if (path[3] == FILE) return relay(stream, url, request, output)
        // ffmpeg asks for a segment from its first byte on, which is all of it.
        val whole = if (request.range == "bytes=0-") Incoming(request.path, null, request.head, request.keepAlive) else request
        val preparation = if (whole.range == null) stream.preparing[url] else null
        preparation?.done?.await()
        val cached = if (whole.range == null) cache.get(url) else null
        if (cached == null) return relay(stream, url, whole, output)
        if (preparation == null) events.onReceived(stream.id, url, cached.length(), 0, true)
        return file(cached, whole, output)
    }

    private fun error(output: OutputStream, status: Int): Boolean {
        output.write("HTTP/1.1 $status Error\r\nContent-Length: 0\r\n\r\n".toByteArray())
        output.flush()
        return true
    }

    // --- playlists ---

    private fun playlist(stream: Stream, url: String, output: OutputStream): Boolean {
        val inline = stream.inline[url]
        var base = url
        val text = inline ?: run {
            val response = fetchPatiently(stream, url, null, playlist = true) ?: return error(output, 502)
            response.use {
                base = it.request.url.toString()
                val body = it.body.byteStream()
                val bytes = ByteArray(MAX_PLAYLIST + 1)
                var size = 0
                while (size < bytes.size) {
                    val read = body.read(bytes, size, bytes.size - size)
                    if (read < 0) break
                    size += read
                }
                if (size > MAX_PLAYLIST) return error(output, 502)
                events.onReceived(stream.id, url, size.toLong(), 0, false)
                String(bytes, 0, size, Charsets.UTF_8)
            }
        }
        if (stream.landed == null) stream.landed = directoryOf(base)
        if (!Playlists.isPlaylist(text)) {
            events.onRefused(stream.id, url, 200, "not a playlist", true)
            return error(output, 502)
        }
        val segments = Playlists.segments(text, base)
        if (segments.isNotEmpty()) {
            stream.timelines[url] = segments
            if (stream.start > 0) prepare(stream.id, stream.start)
        }
        val answer = Playlists.rewrite(text, base, stream.maxHeight) { target, kind -> address(stream.id, target, if (kind == Playlists.Kind.PLAYLIST) PLAYLIST else SEGMENT) }.toByteArray()
        output.write("HTTP/1.1 200 OK\r\nContent-Type: application/vnd.apple.mpegurl\r\nContent-Length: ${answer.size}\r\n\r\n".toByteArray())
        output.write(answer)
        output.flush()
        return true
    }

    // --- segments and files ---

    private fun relay(stream: Stream, url: String, request: Incoming, output: OutputStream): Boolean {
        var response = fetchPatiently(stream, url, request.range, playlist = false) ?: return error(output, 502)
        val length = response.body.contentLength()
        val contentRange = response.header("Content-Range")
        val status = response.code
        val type = response.header("Content-Type") ?: "application/octet-stream"
        // A segment asked for as a whole: kept for the next time. A film-sized file is not.
        val whole = status == 200 && request.path.contains("/$SEGMENT?") && request.range == null && length in 1..SegmentCache.OBJECT_LIMIT_BYTES
        val part = if (whole && !request.head) cache.newPart() else null
        val copy = part?.outputStream()
        try {
            val head = StringBuilder("HTTP/1.1 $status ${if (status == 206) "Partial Content" else "OK"}\r\nContent-Type: $type\r\n")
            if (length >= 0) head.append("Content-Length: $length\r\n") else head.append("Connection: close\r\n")
            if (contentRange != null) head.append("Content-Range: $contentRange\r\n")
            if (status == 206 || response.header("Accept-Ranges") == "bytes") head.append("Accept-Ranges: bytes\r\n")
            output.write(head.append("\r\n").toString().toByteArray())
            output.flush()
            if (request.head) return length >= 0
            val first = contentRange?.let { Regex("bytes (\\d+)-").find(it)?.groupValues?.get(1)?.toLongOrNull() } ?: 0L
            val buffer = ByteArray(BUFFER)
            var sent = 0L
            var reported = 0L
            var receivedNs = 0L
            while (length < 0 || sent < length) {
                if (stream.closed) return false
                val startedAt = System.nanoTime()
                val read = try {
                    response.body.byteStream().read(buffer)
                } catch (error: IOException) {
                    -2
                }
                if (read > 0) {
                    receivedNs += System.nanoTime() - startedAt
                    copy?.write(buffer, 0, read)
                    output.write(buffer, 0, read)
                    sent += read
                    // A long file never ends: what it brings is told as it comes.
                    if (part == null && sent - reported >= REPORT_EVERY) {
                        events.onReceived(stream.id, url, sent - reported, 0, false)
                        reported = sent
                    }
                    continue
                }
                if (length < 0) {
                    // Of unknown length: its end cannot be told from a break unless the read failed.
                    output.flush()
                    break
                }
                // Cut off in the middle: on from here, instead of a hole in the picture.
                response.close()
                response = fetchPatiently(stream, url, "bytes=${first + sent}-${first + length - 1}", playlist = false) ?: return false
                if (response.code != 206) {
                    // Ranges are not known there: from the start again, up to where it stopped.
                    var skip = first + sent
                    val again = response.body.byteStream()
                    while (skip > 0) {
                        val skipped = again.read(buffer, 0, minOf(skip, buffer.size.toLong()).toInt())
                        if (skipped < 0) return false
                        skip -= skipped
                    }
                }
            }
            output.flush()
            events.onReceived(stream.id, url, sent - reported, if (part != null) receivedNs / 1_000_000 else 0, false)
            if (part != null && copy != null && sent == length) {
                copy.close()
                cache.commit(part, url)
            }
            return length >= 0
        } finally {
            response.close()
            runCatching { copy?.close() }
            part?.delete()
        }
    }

    private fun file(file: File, request: Incoming, output: OutputStream): Boolean {
        RandomAccessFile(file, "r").use { source ->
            val total = source.length()
            val range = request.range?.let { Regex("bytes=(\\d+)-(\\d*)").find(it) }
            val from = range?.groupValues?.get(1)?.toLongOrNull() ?: 0L
            val to = minOf(range?.groupValues?.get(2)?.toLongOrNull() ?: (total - 1), total - 1)
            if (from > to) {
                output.write("HTTP/1.1 416 Range Not Satisfiable\r\nContent-Range: bytes */$total\r\nContent-Length: 0\r\n\r\n".toByteArray())
                output.flush()
                return true
            }
            val head = StringBuilder(if (range != null) "HTTP/1.1 206 Partial Content\r\nContent-Range: bytes $from-$to/$total\r\n" else "HTTP/1.1 200 OK\r\n")
            head.append("Content-Type: application/octet-stream\r\nAccept-Ranges: bytes\r\nContent-Length: ${to - from + 1}\r\n\r\n")
            output.write(head.toString().toByteArray())
            if (!request.head) {
                source.seek(from)
                val buffer = ByteArray(BUFFER)
                var left = to - from + 1
                while (left > 0) {
                    val read = source.read(buffer, 0, minOf(left, buffer.size.toLong()).toInt())
                    if (read < 0) return false
                    output.write(buffer, 0, read)
                    left -= read
                }
            }
            output.flush()
            return true
        }
    }

    // --- upstream ---

    private fun fetch(session: String, url: String, range: String?, compressed: Boolean = false, started: (Call) -> Unit = {}): Response {
        val headers = headersOf(session).orEmpty()
        val builder = Request.Builder().url(url)
        for ((name, value) in headers) {
            // The bytes as they are: their count is what mpv is told.
            if (!name.equals("Accept-Encoding", ignoreCase = true) && !name.equals("Range", ignoreCase = true)) builder.header(name, value)
        }
        if (headers.keys.none { it.equals("User-Agent", ignoreCase = true) }) builder.header("User-Agent", DEFAULT_USER_AGENT)
        if (range != null) builder.header("Range", range)
        // Left to itself OkHttp asks for gzip, and an answer it unpacks has no length: nothing could then be
        // told of a download cut short, nor kept in the cache.
        if (!compressed) builder.header("Accept-Encoding", "identity")
        return client.newCall(builder.build()).also(started).execute()
    }

    /** The answer for [url], however long it takes; null once the stream is closed. */
    private fun fetchPatiently(stream: Stream, url: String, range: String?, playlist: Boolean): Response? {
        var attempt = 0
        while (!stream.closed) {
            val renewals = stream.renewals
            var status = 0
            var reason: String
            try {
                val response = fetch(stream.session, stream.rewrite(url), range, compressed = playlist)
                if (response.isSuccessful) return response
                status = response.code
                reason = "HTTP $status"
                response.close()
            } catch (error: IOException) {
                reason = error.message ?: error.javaClass.simpleName
            } catch (error: IllegalArgumentException) {
                status = 400
                reason = error.message ?: "bad address"
            }
            // What the server says no to, it will say no to again; the rest may pass.
            val final = status in 400..499 && status != 408 && status != 429
            if (!final && attempt < retryDelaysMs.size) {
                waitForRenewal(stream, renewals, retryDelaysMs[attempt++])
                continue
            }
            events.onRefused(stream.id, url, status, reason, playlist)
            waitForRenewal(stream, renewals, Long.MAX_VALUE)
            attempt = 0
        }
        return null
    }

    private fun waitForRenewal(stream: Stream, renewals: Int, ms: Long) {
        val until = if (ms == Long.MAX_VALUE) Long.MAX_VALUE else System.nanoTime() / 1_000_000 + ms
        synchronized(stream.lock) {
            while (!stream.closed && stream.renewals == renewals) {
                val left = if (until == Long.MAX_VALUE) 0 else until - System.nanoTime() / 1_000_000
                if (until != Long.MAX_VALUE && left <= 0) return
                stream.lock.wait(left)
            }
        }
    }

    private fun decodeData(url: String): String {
        val body = url.substringAfter(',', "")
        return if (url.substringBefore(',').endsWith(";base64")) String(Base64.getDecoder().decode(body), Charsets.UTF_8) else URLDecoder.decode(body, "UTF-8")
    }

    private fun directoryOf(url: String): String {
        val path = url.substringBefore('#').substringBefore('?')
        return path.substring(0, path.lastIndexOf('/') + 1)
    }

    private companion object {
        /** Of one playlist, for one seek. */
        const val PREPARE_AT_MOST = 6
        const val PLAYLIST = "p.m3u8"
        const val SEGMENT = "s"
        const val FILE = "f"
        const val BUFFER = 64 * 1024
        const val MAX_LINE = 64 * 1024
        const val MAX_PLAYLIST = 8 * 1024 * 1024
        const val REPORT_EVERY = 256L * 1024
        const val DEFAULT_USER_AGENT =
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
    }
}
