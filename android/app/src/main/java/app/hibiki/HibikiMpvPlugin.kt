package app.hibiki

import android.graphics.Bitmap
import android.net.Uri
import android.util.Base64
import app.hibiki.mpv.MpvPlayer
import app.hibiki.mpv.MpvStreamServer
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.concurrent.TimeUnit

/**
 * The page's hold on mpv (mpv/MpvPlayer) and on the server that brings it its streams
 * (mpv/MpvStreamServer). Everything mpv has to say goes out as the one event "mpv".
 */
@CapacitorPlugin(name = "HibikiMpv")
class HibikiMpvPlugin : Plugin() {
    private var player: MpvPlayer? = null
    private var stream: String? = null
    @Volatile private var load = 0

    private val server by lazy {
        MpvStreamServer(
            // A seek leaves a request behind that nobody reads: it must not hold up the next ones.
            Http.client.newBuilder().dispatcher(okhttp3.Dispatcher().apply { maxRequestsPerHost = 16 }).readTimeout(20, TimeUnit.SECONDS).build(),
            File(context.cacheDir, "mpv-segments"),
            { session -> StreamProxy.headers(session) },
            ::localFile,
            object : MpvStreamServer.Events {
                override fun onReceived(stream: String, url: String, bytes: Long, ms: Long, fromCache: Boolean) = send(stream, "received") {
                    put("url", url); put("bytes", bytes); put("ms", ms); put("cached", fromCache)
                }

                override fun onRefused(stream: String, url: String, status: Int, reason: String, playlist: Boolean) = send(stream, "refused") {
                    put("status", status); put("reason", reason); put("playlist", playlist)
                }
            },
        )
    }

    private inline fun send(from: String, type: String, fill: JSObject.() -> Unit) {
        if (from == stream) notifyListeners("mpv", JSObject().apply { put("load", load); put("type", type); fill() })
    }

    /** A downloaded episode, as the page addresses it (Capacitor.convertFileSrc). Only files of the app's own. */
    private fun localFile(url: String): File? {
        val uri = Uri.parse(url)
        val path = uri.path ?: return null
        if (uri.host != bridge.host || !path.startsWith(FILE_PREFIX)) return null
        val file = File(path.removePrefix(FILE_PREFIX)).canonicalFile
        val roots = listOfNotNull(context.dataDir, context.filesDir) + context.getExternalFilesDirs(null).filterNotNull()
        return file.takeIf { it.isFile && roots.any { root -> it.startsWith(root.canonicalFile) } }
    }

    private fun PluginCall.number(name: String, otherwise: Double): Double = data.optDouble(name, otherwise)

    @PluginMethod
    fun load(call: PluginCall) {
        val url = call.getString("url") ?: return call.reject("url is missing")
        val hls = call.getBoolean("hls", false) == true
        val audio = call.getString("audioUrl")
        stream?.let { server.close(it) }
        val opened = server.open(call.getString("session").orEmpty(), call.getInt("maxHeight", 0) ?: 0, call.number("start", 0.0))
        stream = opened
        load = call.getInt("load", 0) ?: 0
        val target = player ?: MpvPlayer(activity, bridge.webView) { event -> notifyListeners("mpv", event) }.also { player = it }
        target.play(
            MpvPlayer.Request(
                load = load,
                address = server.address(opened, url, hls),
                audioAddress = audio?.let { server.address(opened, it, true) },
                hls = hls,
                startSeconds = call.number("start", 0.0),
                paused = call.getBoolean("paused", false) == true,
                speed = call.number("speed", 1.0),
                volume = call.number("volume", 1.0),
                muted = call.getBoolean("muted", false) == true,
                bufferSeconds = call.getInt("bufferSeconds", 40) ?: 40,
                stableVolume = call.getBoolean("stableVolume", false) == true,
            ),
        )
        call.resolve()
    }

    @PluginMethod
    fun stop(call: PluginCall) {
        val ended = call.getInt("load", 0) ?: 0
        if (ended == load) {
            stream?.let { server.close(it) }
            stream = null
            player?.stop(ended)
        }
        call.resolve()
    }

    /** The page has started anew: nothing of the one before may go on playing under it. */
    @PluginMethod
    fun release(call: PluginCall) {
        stream?.let { server.close(it) }
        stream = null
        player?.release()
        call.resolve()
    }

    @PluginMethod
    fun setPaused(call: PluginCall) {
        player?.setPaused(call.getBoolean("value", false) == true)
        call.resolve()
    }

    @PluginMethod
    fun seek(call: PluginCall) {
        val position = call.number("position", 0.0)
        stream?.let { server.prepare(it, position) }
        player?.seek(position)
        call.resolve()
    }

    @PluginMethod
    fun setSpeed(call: PluginCall) {
        player?.setSpeed(call.number("value", 1.0))
        call.resolve()
    }

    @PluginMethod
    fun setVolume(call: PluginCall) {
        player?.setVolume(call.number("value", 1.0), call.getBoolean("muted", false) == true)
        call.resolve()
    }

    @PluginMethod
    fun setStableVolume(call: PluginCall) {
        player?.setStableVolume(call.getBoolean("value", false) == true)
        call.resolve()
    }

    @PluginMethod
    fun setBuffer(call: PluginCall) {
        player?.setBuffer(call.getInt("seconds", 40) ?: 40, call.getBoolean("hold", false) == true)
        call.resolve()
    }

    @PluginMethod
    fun setAudioTrack(call: PluginCall) {
        player?.setAudioTrack(call.getInt("id", 1) ?: 1)
        call.resolve()
    }

    @PluginMethod
    fun setView(call: PluginCall) {
        player?.setView(call.getBoolean("fill", false) == true, call.number("scale", 1.0), call.number("panX", 0.0), call.number("panY", 0.0))
        call.resolve()
    }

    @PluginMethod
    fun renew(call: PluginCall) {
        val from = call.getString("from")
        val to = call.getString("to")
        val current = stream
        if (from != null && to != null && current != null && call.getInt("load", 0) == load) server.renew(current, from, to)
        call.resolve()
    }

    @PluginMethod
    fun statistics(call: PluginCall) {
        val target = player ?: return call.resolve()
        target.statistics { call.resolve(it) }
    }

    /** `luma`: one byte per pixel instead of a JPEG, for finding bars in the picture. */
    @PluginMethod
    fun capture(call: PluginCall) {
        val target = player ?: return call.resolve()
        val luma = call.getBoolean("luma", false) == true
        target.capture((call.getInt("width", 400) ?: 400).coerceIn(16, 1920)) { bitmap, part ->
            if (bitmap == null || part == null) return@capture call.resolve()
            val result = JSObject().put("width", bitmap.width).put("height", bitmap.height).put("part", JSArray(part.toList()))
            if (luma) {
                val pixels = IntArray(bitmap.width * bitmap.height)
                bitmap.getPixels(pixels, 0, bitmap.width, 0, 0, bitmap.width, bitmap.height)
                val bytes = ByteArray(pixels.size) { index ->
                    val pixel = pixels[index]
                    (((pixel shr 16 and 0xff) * 299 + (pixel shr 8 and 0xff) * 587 + (pixel and 0xff) * 114) / 1000).toByte()
                }
                result.put("luma", Base64.encodeToString(bytes, Base64.NO_WRAP))
            } else {
                val jpeg = ByteArrayOutputStream()
                bitmap.compress(Bitmap.CompressFormat.JPEG, 80, jpeg)
                result.put("dataUrl", "data:image/jpeg;base64," + Base64.encodeToString(jpeg.toByteArray(), Base64.NO_WRAP))
            }
            bitmap.recycle()
            call.resolve(result)
        }
    }

    /** Segments of the next episode, into the cache its first request looks in. */
    @PluginMethod
    fun preload(call: PluginCall) {
        val urls = call.getArray("urls")?.toList<String>().orEmpty()
        val session = call.getString("session").orEmpty()
        Http.io.execute {
            try {
                call.resolve(JSObject().put("bytes", server.preload(session, urls)))
            } catch (error: Exception) {
                call.reject(error.message ?: "preload failed", error)
            }
        }
    }

    @PluginMethod
    fun cacheSize(call: PluginCall) = Http.io.execute { call.resolve(JSObject().put("bytes", server.cacheSize())) }

    @PluginMethod
    fun clearCache(call: PluginCall) = Http.io.execute {
        server.clearCache()
        call.resolve()
    }

    override fun handleOnDestroy() {
        player?.shutdown()
        player = null
        stream?.let { server.close(it) }
        stream = null
        super.handleOnDestroy()
    }

    private companion object {
        const val FILE_PREFIX = "/_capacitor_file_"
    }
}
