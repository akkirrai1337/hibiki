package app.hibiki.mpv

import android.app.ActivityManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Rect
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.audiofx.DynamicsProcessing
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.os.Looper
import android.util.Log
import android.view.PixelCopy
import android.view.SurfaceHolder
import android.view.SurfaceView
import android.view.View
import android.view.ViewGroup
import androidx.annotation.RequiresApi
import androidx.core.content.ContextCompat
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import dev.jdtech.mpv.MPVLib
import org.json.JSONObject
import java.util.Locale
import kotlin.math.cbrt
import kotlin.math.ln
import kotlin.math.max
import kotlin.math.min

/**
 * mpv under the page: the picture on a surface behind the web view, which goes transparent while it is
 * there and draws the player's controls and subtitles over it. The page drives it (HibikiMpvPlugin) and
 * hears of it through [emit]; every event carries the number of the load it belongs to.
 *
 * mpv itself is only touched on [control], but for the surface: Android takes that back the moment
 * surfaceDestroyed returns, so there it is let go of on the main thread. [lock] keeps the two apart.
 */
class MpvPlayer(private val context: Context, private val webView: View, private val emit: (JSObject) -> Unit) {
    class Request(
        val load: Int,
        val address: String,
        val audioAddress: String?,
        val hls: Boolean,
        val startSeconds: Double,
        val paused: Boolean,
        val speed: Double,
        val volume: Double,
        val muted: Boolean,
        val bufferSeconds: Int,
        val stableVolume: Boolean,
    )

    private val main = Handler(Looper.getMainLooper())
    private val thread = HandlerThread("mpv-control").apply { start() }
    private val control = Handler(thread.looper)
    private val lock = Any()
    private var mpv: MPVLib? = null

    // Main thread only.
    private var surfaceView: SurfaceView? = null
    private var surfaceReady = false

    // What the page asked for last, kept for a surface that comes back and an mpv that is made anew.
    @Volatile private var load = 0
    @Volatile private var paused = true
    @Volatile private var bufferSeconds = 40
    @Volatile private var held = false
    @Volatile private var hls = false

    /** Files handed to mpv whose start it has not reported yet: until it has, what it says is of the one before. */
    @Volatile private var starting = 0
    @Volatile private var position = 0.0
    @Volatile private var buffered = 0.0
    @Volatile private var lastTimeSentAt = 0L
    @Volatile private var pictureOff = false

    private val audioManager = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    private val audioSession = audioManager.generateAudioSessionId()
    private var dynamics: Any? = null

    // --- the page's side ---

    fun play(request: Request) {
        load = request.load
        paused = request.paused
        showSurface()
        control.removeCallbacks(releaseIdle)
        control.post {
            val player = synchronized(lock) { mpv ?: create()?.also { mpv = it } }
            if (player == null) {
                send(request.load, "error") { put("reason", "mpv could not start"); put("engine", true) }
                return@post
            }
            if (load != request.load) return@post
            bufferSeconds = request.bufferSeconds
            held = false
            applyBuffer(player)
            position = request.startSeconds
            buffered = request.startSeconds
            player.setPropertyString("start", if (request.startSeconds > 0) number(request.startSeconds) else "none")
            // A segment need not begin with a keyframe - Kodik's are 6 s long with one every 7.5 - so a seek
            // sets out this much earlier and decodes on to the exact place, instead of starting past it.
            hls = request.hls
            player.setPropertyString("hr-seek-demuxer-offset", if (request.hls) EARLY_SECONDS.toString() else "0")
            player.setPropertyDouble("speed", request.speed)
            applyVolume(player, request.volume, request.muted)
            player.setPropertyBoolean("pause", request.paused)
            player.setPropertyString("vid", if (pictureOff) "no" else "auto")
            player.setPropertyString("aid", "auto")
            player.command(arrayOf("change-list", "audio-files", "clr", ""))
            if (request.audioAddress != null) player.command(arrayOf("change-list", "audio-files", "append", request.audioAddress))
            applyStableVolume(request.stableVolume)
            starting++
            player.command(arrayOf("loadfile", request.address, "replace"))
            if (!request.paused) requestFocus()
        }
    }

    fun setPaused(value: Boolean) {
        paused = value
        withPlayer { player ->
            player.setPropertyBoolean("pause", value)
            if (value) abandonFocus() else requestFocus()
        }
    }

    fun seek(seconds: Double) = withPlayer { player ->
        position = seconds
        val cachedTo = cachedTo(player, seconds)
        // What mpv holds it knows the keyframes of: no need to set out early there.
        player.setPropertyString("hr-seek-demuxer-offset", if (hls && cachedTo == null) EARLY_SECONDS.toString() else "0")
        buffered = cachedTo ?: seconds
        player.command(arrayOf("seek", number(seconds), "absolute+exact"))
    }

    /** The end of the stretch mpv holds in memory around [seconds], or null when it has to be loaded. */
    private fun cachedTo(player: MPVLib, seconds: Double): Double? {
        val state = player.getPropertyString("demuxer-cache-state") ?: return null
        val ranges = runCatching { JSONObject(state).optJSONArray("seekable-ranges") }.getOrNull() ?: return null
        for (index in 0 until ranges.length()) {
            val range = ranges.optJSONObject(index) ?: continue
            if (seconds >= range.optDouble("start") && seconds < range.optDouble("end")) return range.optDouble("end")
        }
        return null
    }

    fun setSpeed(value: Double) = withPlayer { it.setPropertyDouble("speed", value) }

    fun setVolume(value: Double, muted: Boolean) = withPlayer { applyVolume(it, value, muted) }

    fun setStableVolume(enabled: Boolean) = control.post { applyStableVolume(enabled) }

    fun setBuffer(seconds: Int, hold: Boolean) = withPlayer { player ->
        bufferSeconds = seconds
        held = hold
        applyBuffer(player)
    }

    fun setAudioTrack(id: Int) = withPlayer { it.setPropertyString("aid", id.toString()) }

    /** [scale] over the picture filling the screen; [panX] and [panY] in widths and heights of the scaled picture. */
    fun setView(fill: Boolean, scale: Double, panX: Double, panY: Double) = withPlayer { player ->
        player.setPropertyDouble("panscan", if (fill) 1.0 else 0.0)
        player.setPropertyDouble("video-zoom", if (fill) ln(max(1.0, scale)) / ln(2.0) else 0.0)
        player.setPropertyDouble("video-pan-x", if (fill) panX else 0.0)
        player.setPropertyDouble("video-pan-y", if (fill) panY else 0.0)
    }

    /** Ends [forLoad], unless another one has taken its place. mpv is kept a while for the next episode. */
    fun stop(forLoad: Int) {
        control.post {
            if (load != forLoad) return@post
            load = 0
            paused = true
            abandonFocus()
            synchronized(lock) { mpv }?.command(arrayOf("stop"))
            control.removeCallbacks(releaseIdle)
            control.postDelayed(releaseIdle, IDLE_MS)
        }
        main.postDelayed({ if (load == 0) hideSurface() }, SURFACE_LINGER_MS)
    }

    /** Everything goes: the page was restarted, or the app is closing. */
    fun release() {
        load = 0
        main.post { letGo() }
    }

    /** Main thread: the activity is going. */
    fun shutdown() {
        load = 0
        letGo()
        thread.quitSafely()
    }

    /** The surface first: mpv must not be drawing on it when it goes. */
    private fun letGo() {
        hideSurface()
        control.removeCallbacks(releaseIdle)
        control.post(releaseIdle)
    }

    private val releaseIdle = Runnable {
        if (load != 0) return@Runnable
        abandonFocus()
        applyStableVolume(false)
        val player = synchronized(lock) { mpv.also { mpv = null } }
        starting = 0
        player?.destroy()
    }

    // --- mpv ---

    private fun withPlayer(action: (MPVLib) -> Unit) {
        control.post {
            val player = synchronized(lock) { mpv } ?: return@post
            action(player)
        }
    }

    private fun create(): MPVLib? {
        val player = try {
            MPVLib.create(context) ?: return null
        } catch (error: Throwable) {
            // No library for this processor (they are packed for ARM only): the page plays it itself.
            Log.w(TAG, "mpv is not available", error)
            return null
        }
        player.requestLogMessages("warn")
        val lowMemory = (context.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager).isLowRamDevice
        val options = linkedMapOf(
            "config" to "no", "load-scripts" to "no", "ytdl" to "no", "terminal" to "no",
            "osc" to "no", "osd-level" to "0", "input-default-bindings" to "no", "input-vo-keyboard" to "no",
            "profile" to "fast",
            "vo" to "gpu", "gpu-context" to "android", "opengl-es" to "yes",
            "hwdec" to "mediacodec,mediacodec-copy", "hwdec-codecs" to "h264,hevc,mpeg4,mpeg2video,vp8,vp9,av1",
            "ao" to "audiotrack,opensles", "audiotrack-session-id" to audioSession.toString(),
            // The page draws the subtitles, with its own style and place for them.
            "sid" to "no", "sub-auto" to "no", "audio-file-auto" to "no",
            "idle" to "yes", "force-window" to "no",
            // The last picture stays at the end, as in the page's own player, and the page says what follows.
            "keep-open" to "yes", "keep-open-pause" to "no",
            "hr-seek" to "yes",
            "cache" to "yes", "cache-pause-wait" to "1",
            "demuxer-max-bytes" to if (lowMemory) "48MiB" else "96MiB",
            "demuxer-max-back-bytes" to if (lowMemory) "12MiB" else "32MiB",
            // MpvStreamServer answers when it has something: a wait there is not a dead connection.
            "network-timeout" to "0",
            // Its addresses have none of the file names ffmpeg goes by.
            "demuxer-lavf-o" to "allowed_extensions=ALL,extension_picky=0",
        )
        for ((name, value) in options) {
            val result = player.setOptionString(name, value)
            if (result < 0) Log.w(TAG, "option $name=$value: $result")
        }
        try {
            player.init()
        } catch (error: Throwable) {
            Log.w(TAG, "mpv did not start", error)
            runCatching { player.destroy() }
            return null
        }
        player.addObserver(observer)
        player.addLogObserver(logs)
        with(MPVLib.MpvFormat) {
            player.observeProperty("time-pos", MPV_FORMAT_DOUBLE)
            player.observeProperty("duration", MPV_FORMAT_DOUBLE)
            player.observeProperty("demuxer-cache-time", MPV_FORMAT_DOUBLE)
            player.observeProperty("paused-for-cache", MPV_FORMAT_FLAG)
            player.observeProperty("eof-reached", MPV_FORMAT_FLAG)
            player.observeProperty("video-out-params/dw", MPV_FORMAT_INT64)
            player.observeProperty("video-out-params/dh", MPV_FORMAT_INT64)
        }
        main.post { attach() }
        return player
    }

    private fun applyBuffer(player: MPVLib) {
        val seconds = number(if (held) 0.0 else bufferSeconds.toDouble())
        player.setPropertyString("cache-secs", seconds)
        player.setPropertyString("demuxer-readahead-secs", seconds)
    }

    private fun applyVolume(player: MPVLib, value: Double, muted: Boolean) {
        // mpv's volume is cubic, the page's linear.
        player.setPropertyDouble("volume", cbrt(value.coerceIn(0.0, 1.0)) * 100)
        player.setPropertyBoolean("mute", muted)
    }

    private var lastLine = ""
    private val logs = object : MPVLib.LogObserver {
        override fun logMessage(prefix: String, level: Int, text: String) {
            // The addresses carry the stream's link, which plays for anyone who has it.
            val line = text.trim().replace(Regex("https?://\\S+"), "<address>")
            // A stream joined between keyframes has the decoder complain of every frame up to the next one.
            if (line.isEmpty() || line == lastLine || NOISE.containsMatchIn(line)) return
            lastLine = line
            send(load, "log") { put("message", "$prefix: $line") }
        }
    }

    private var width = 0L
    private var height = 0L

    private val observer = object : MPVLib.EventObserver {
        override fun event(eventId: Int) {
            when (eventId) {
                MPVLib.MpvEvent.MPV_EVENT_START_FILE -> starting = max(0, starting - 1)
                MPVLib.MpvEvent.MPV_EVENT_FILE_LOADED -> if (starting == 0) {
                    val current = load
                    withPlayer { if (load == current) loaded(it, current) }
                }
                MPVLib.MpvEvent.MPV_EVENT_PLAYBACK_RESTART -> if (starting == 0) {
                    val current = load
                    // By way of the same queue as "loaded", which must come first.
                    withPlayer { send(current, "restart") { put("position", it.getPropertyDouble("time-pos") ?: position) } }
                }
            }
        }

        override fun eventEndFile(reason: Int, error: Int) {
            if (starting == 0 && reason == MPVLib.MpvEndFileReason.MPV_END_FILE_REASON_ERROR) {
                send(load, "error") { put("reason", "mpv could not play the stream ($error)") }
            }
        }

        override fun eventProperty(property: String, value: Double) {
            if (starting > 0) return
            when (property) {
                "time-pos" -> {
                    position = value
                    val now = System.currentTimeMillis()
                    if (now - lastTimeSentAt < TIME_EVERY_MS) return
                    lastTimeSentAt = now
                    send(load, "time") { put("position", value); put("buffered", buffered) }
                }
                "demuxer-cache-time" -> {
                    buffered = value
                    val now = System.currentTimeMillis()
                    if (now - lastTimeSentAt < TIME_EVERY_MS) return
                    lastTimeSentAt = now
                    send(load, "time") { put("position", position); put("buffered", value) }
                }
                "duration" -> send(load, "duration") { put("duration", value) }
            }
        }

        override fun eventProperty(property: String, value: Boolean) {
            if (starting > 0) return
            when (property) {
                "paused-for-cache" -> send(load, "buffering") { put("value", value) }
                "eof-reached" -> if (value) send(load, "ended") { put("position", position) }
            }
        }

        override fun eventProperty(property: String, value: Long) {
            when (property) {
                "video-out-params/dw" -> width = value
                "video-out-params/dh" -> height = value
                else -> return
            }
            if (starting == 0 && width > 0 && height > 0) send(load, "size") { put("width", width); put("height", height) }
        }
    }

    private fun loaded(player: MPVLib, current: Int) {
        val tracks = JSArray()
        for (index in 0 until (player.getPropertyInt("track-list/count") ?: 0)) {
            if (player.getPropertyString("track-list/$index/type") != "audio") continue
            tracks.put(JSObject().apply {
                put("id", player.getPropertyInt("track-list/$index/id") ?: 0)
                put("title", player.getPropertyString("track-list/$index/title"))
                put("lang", player.getPropertyString("track-list/$index/lang"))
                put("selected", player.getPropertyBoolean("track-list/$index/selected") ?: false)
            })
        }
        send(current, "loaded") {
            put("duration", player.getPropertyDouble("duration") ?: 0.0)
            put("audioTracks", tracks)
        }
    }

    /** Frames shown late or not at all since the file was opened, and how the picture is decoded. */
    fun statistics(answer: (JSObject) -> Unit) {
        control.post {
            val player = synchronized(lock) { mpv }
            answer(JSObject().apply {
                if (player == null) return@apply
                put("dropped", (player.getPropertyInt("frame-drop-count") ?: 0) + (player.getPropertyInt("decoder-frame-drop-count") ?: 0))
                put("shown", player.getPropertyInt("estimated-frame-number") ?: 0)
                put("decoder", player.getPropertyString("hwdec-current") ?: "")
                put("codec", player.getPropertyString("video-codec") ?: "")
            })
        }
    }

    private inline fun send(forLoad: Int, type: String, fill: JSObject.() -> Unit = {}) {
        if (forLoad == 0) return
        emit(JSObject().apply { put("load", forLoad); put("type", type); fill() })
    }

    private fun number(value: Double): String = String.format(Locale.ROOT, "%.3f", value)

    // --- the surface ---

    private fun showSurface() = main.post {
        if (surfaceView != null) return@post
        val parent = webView.parent as? ViewGroup ?: return@post
        val view = SurfaceView(context)
        view.holder.addCallback(surfaceCallback)
        parent.addView(view, parent.indexOfChild(webView), ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        webView.setBackgroundColor(Color.TRANSPARENT)
        surfaceView = view
    }

    private fun hideSurface() {
        val view = surfaceView ?: return
        surfaceView = null
        (view.parent as? ViewGroup)?.removeView(view)
        webView.setBackgroundColor(ContextCompat.getColor(context, app.hibiki.R.color.splash_background))
    }

    private val surfaceCallback = object : SurfaceHolder.Callback {
        override fun surfaceCreated(holder: SurfaceHolder) {
            surfaceReady = true
            attach()
        }

        override fun surfaceChanged(holder: SurfaceHolder, format: Int, width: Int, height: Int) {
            synchronized(lock) { mpv?.setPropertyString("android-surface-size", "${width}x$height") }
        }

        override fun surfaceDestroyed(holder: SurfaceHolder) {
            surfaceReady = false
            synchronized(lock) {
                val player = mpv ?: return
                // Sound going on with nobody to see the picture: no reason to decode it.
                if (!paused) {
                    pictureOff = true
                    player.setPropertyString("vid", "no")
                }
                player.setPropertyString("vo", "null")
                player.setPropertyString("force-window", "no")
                player.detachSurface()
            }
        }
    }

    /** Main thread. Whichever of the surface and mpv comes second gets them together. */
    private fun attach() {
        val holder = surfaceView?.holder ?: return
        if (!surfaceReady || !holder.surface.isValid) return
        synchronized(lock) {
            val player = mpv ?: return
            player.attachSurface(holder.surface)
            val frame = holder.surfaceFrame
            player.setPropertyString("android-surface-size", "${frame.width()}x${frame.height()}")
            player.setPropertyString("force-window", "yes")
            player.setPropertyString("vo", "gpu")
            if (pictureOff) {
                pictureOff = false
                player.setPropertyString("vid", "auto")
            }
        }
    }

    /**
     * The picture on screen, [width] pixels wide and without the black around it, and which part of the
     * whole picture that is (some is off screen while it fills the screen); null when there is none.
     */
    fun capture(width: Int, answer: (Bitmap?, DoubleArray?) -> Unit) {
        control.post {
            val player = synchronized(lock) { mpv }
            val view = surfaceView
            if (player == null || view == null || !surfaceReady || load == 0) return@post answer(null, null)
            fun side(name: String) = player.getPropertyInt("osd-dimensions/$name") ?: 0
            val (w, h) = side("w") to side("h")
            val (left, top) = side("ml") to side("mt")
            val (right, bottom) = w - side("mr") to h - side("mb")
            val shown = Rect(max(0, left), max(0, top), min(w, right), min(h, bottom))
            if (shown.width() <= 0 || shown.height() <= 0) return@post answer(null, null)
            val bitmap = Bitmap.createBitmap(width, max(1, width * shown.height() / shown.width()), Bitmap.Config.ARGB_8888)
            val part = doubleArrayOf(
                (shown.left - left).toDouble() / (right - left), (shown.top - top).toDouble() / (bottom - top),
                shown.width().toDouble() / (right - left), shown.height().toDouble() / (bottom - top),
            )
            try {
                PixelCopy.request(view, shown, bitmap, { result ->
                    if (result == PixelCopy.SUCCESS) answer(bitmap, part) else answer(null, null)
                }, control)
            } catch (_: IllegalArgumentException) {
                // The surface went away in between.
                answer(null, null)
            }
        }
    }

    // --- sound: what the web view does for its own player ---

    private var focusRequest: AudioFocusRequest? = null
    private var resumeOnFocus = false
    private var noisyRegistered = false

    private val focusListener = AudioManager.OnAudioFocusChangeListener { change ->
        when (change) {
            AudioManager.AUDIOFOCUS_LOSS -> pauseForSystem(false)
            AudioManager.AUDIOFOCUS_LOSS_TRANSIENT -> pauseForSystem(true)
            AudioManager.AUDIOFOCUS_GAIN -> if (resumeOnFocus) {
                resumeOnFocus = false
                paused = false
                withPlayer { it.setPropertyBoolean("pause", false) }
                send(load, "resumed")
            }
        }
    }

    /** Headphones pulled out: the sound must not go on from the speaker. */
    private val noisyReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) = pauseForSystem(false)
    }

    private fun pauseForSystem(resumeLater: Boolean) {
        if (!resumeLater) resumeOnFocus = false
        if (paused) return
        paused = true
        resumeOnFocus = resumeLater
        withPlayer { it.setPropertyBoolean("pause", true) }
        send(load, "paused")
    }

    private fun requestFocus() {
        resumeOnFocus = false
        val request = focusRequest ?: AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
            .setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_MOVIE).build())
            .setOnAudioFocusChangeListener(focusListener, control)
            .build().also { focusRequest = it }
        audioManager.requestAudioFocus(request)
        if (!noisyRegistered) {
            noisyRegistered = true
            ContextCompat.registerReceiver(context, noisyReceiver, IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY), ContextCompat.RECEIVER_NOT_EXPORTED)
        }
    }

    private fun abandonFocus() {
        resumeOnFocus = false
        focusRequest?.let { audioManager.abandonAudioFocusRequest(it) }
        focusRequest = null
        if (noisyRegistered) {
            noisyRegistered = false
            runCatching { context.unregisterReceiver(noisyReceiver) }
        }
    }

    private fun applyStableVolume(enabled: Boolean) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) return
        try {
            if (!enabled) {
                (dynamics as? DynamicsProcessing)?.release()
                dynamics = null
            } else if (dynamics == null) {
                dynamics = compressor().apply { this.enabled = true }
            }
        } catch (error: RuntimeException) {
            // Some phones have no such effect: the sound stays as it is.
            Log.w(TAG, "stable volume is not available", error)
            dynamics = null
        }
    }

    /** As the page's own (stableVolume.ts): 4:1 above -28 dB with a soft knee, and the loudness given back. */
    @RequiresApi(Build.VERSION_CODES.P)
    private fun compressor(): DynamicsProcessing {
        val band = DynamicsProcessing.MbcBand(true, 20_000f, 5f, 250f, 4f, -28f, 24f, -90f, 1f, 0f, 11f)
        val config = DynamicsProcessing.Config.Builder(DynamicsProcessing.VARIANT_FAVOR_TIME_RESOLUTION, 2, false, 0, true, 1, false, 0, true)
            .setMbcAllChannelsTo(DynamicsProcessing.Mbc(true, true, 1).apply { setBand(0, band) })
            .setLimiterAllChannelsTo(DynamicsProcessing.Limiter(true, true, 0, 1f, 60f, 10f, -1f, 0f))
            .build()
        return DynamicsProcessing(0, audioSession, config)
    }

    companion object {
        /** How far before the wanted place an HLS stream is read from (MpvStreamServer.prepare loads it at once). */
        const val EARLY_SECONDS = 9
        private const val TAG = "HibikiMpv"
        private val NOISE = Regex("non-existing PPS|decode_slice_header|no frame!|Audio device underrun")
        private const val TIME_EVERY_MS = 200L
        /** The next episode opens within this; after it, mpv's memory is worth more than its start-up. */
        private const val IDLE_MS = 20_000L
        private const val SURFACE_LINGER_MS = 1_500L
    }
}
