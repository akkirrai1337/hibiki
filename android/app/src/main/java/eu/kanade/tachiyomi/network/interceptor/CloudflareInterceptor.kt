package eu.kanade.tachiyomi.network.interceptor

import android.content.Context
import android.webkit.CookieManager
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.core.content.ContextCompat
import eu.kanade.tachiyomi.network.AndroidCookieJar
import okhttp3.Cookie
import okhttp3.Headers
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.Interceptor
import okhttp3.Request
import okhttp3.Response
import org.jsoup.Jsoup
import java.io.IOException
import java.util.Locale
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * Solves Cloudflare's browser challenge the way Aniyomi does: when a request is answered with the
 * challenge page, the URL is loaded in a hidden WebView until it earns a `cf_clearance` cookie
 * (shared with OkHttp through [AndroidCookieJar]), then the request is retried.
 */
class CloudflareInterceptor(
    private val context: Context,
    private val cookieJar: AndroidCookieJar,
    private val defaultUserAgentProvider: () -> String,
) : Interceptor {
    private val executor = ContextCompat.getMainExecutor(context)

    override fun intercept(chain: Interceptor.Chain): Response {
        val request = chain.request()
        val response = chain.proceed(request)
        if (!shouldIntercept(response)) {
            // Anubis's wall is passed in the application's check window, not in a hidden WebView here: the
            // error names it, the person presses "Пройти проверку", and the auth cookie that window earns is
            // in the WebView's cookie store, which this client shares, sent with the same default User-Agent.
            if (AnubisWall.isChallenge(response)) {
                response.close()
                AnubisHosts.remember(context, request.url.host)
                throw AnubisChallengeException(request.url.toString())
            }
            CloudflareChallenges.clearHost(request.url.toString())
            return response
        }
        if (!supportsWebView()) return response

        val headers = safeHeaders(request.headers)
        try {
            response.close()
            cookieJar.remove(request.url, COOKIE_NAMES, 0)
            val oldCookie = cookieJar.get(request.url).firstOrNull { it.name == "cf_clearance" }
            resolveWithWebView(request, oldCookie, headers)
            CloudflareChallenges.clearHost(request.url.toString())
            return chain.proceed(request)
        } catch (error: CloudflareBypassException) {
            // OkHttp's enqueue only handles IOException; anything else would crash the app.
            CloudflareChallenges.report(request.url.toString(), headers)
            throw CloudflareChallengeException(request.url.toString(), error)
        } catch (error: Exception) {
            throw if (error is IOException) error else IOException(error)
        }
    }

    private fun shouldIntercept(response: Response): Boolean {
        if (response.code !in ERROR_CODES || response.header("Server") !in SERVER_CHECK) return false
        // Cloudflare says so itself, whatever the body is (an ajax answer, a body already read).
        if (response.header("cf-mitigated").equals("challenge", ignoreCase = true)) return true
        val document = Jsoup.parse(response.peekBody(Long.MAX_VALUE).string(), response.request.url.toString())
        // Solve only a captcha/JS challenge, not a geo block.
        return document.getElementById("challenge-error-title") != null ||
            document.getElementById("challenge-error-text") != null
    }

    private fun supportsWebView(): Boolean = runCatching { CookieManager.getInstance(); true }.getOrDefault(false)

    private fun resolveWithWebView(originalRequest: Request, oldCookie: Cookie?, headers: Map<String, String>) {
        // OkHttp has no asynchronous interceptors, so this thread waits for the WebView.
        val latch = CountDownLatch(1)
        var webView: WebView? = null
        var challengeFound = false
        var bypassed = false
        val requestUrl = originalRequest.url.toString()

        executor.execute {
            val view = WebView(context).apply {
                CookieManager.getInstance().acceptThirdPartyCookies(this)
                settings.javaScriptEnabled = true
                settings.domStorageEnabled = true
                settings.cacheMode = WebSettings.LOAD_DEFAULT
                // Chromium resets an empty User-Agent to its own default, so never send one.
                settings.userAgentString = originalRequest.header("User-Agent") ?: defaultUserAgentProvider()
            }
            webView = view
            view.webViewClient = object : WebViewClient() {
                override fun onPageFinished(view: WebView, url: String) {
                    val cleared = cookieJar.get(requestUrl.toHttpUrl())
                        .firstOrNull { it.name == "cf_clearance" }
                        .let { it != null && it != oldCookie }
                    if (cleared) {
                        bypassed = true
                        latch.countDown()
                    }
                    // The first load did not show the challenge: nothing to wait for.
                    if (url == requestUrl && !challengeFound) latch.countDown()
                }

                override fun onReceivedHttpError(
                    view: WebView?,
                    request: WebResourceRequest?,
                    errorResponse: WebResourceResponse?,
                ) {
                    if (request?.isForMainFrame == true) {
                        if (errorResponse?.statusCode in ERROR_CODES) challengeFound = true else latch.countDown()
                    }
                }
            }
            view.loadUrl(requestUrl, headers)
        }

        latch.await(CHALLENGE_TIMEOUT_SECONDS, TimeUnit.SECONDS)
        executor.execute { webView?.run { stopLoading(); destroy() } }
        if (!bypassed) throw CloudflareBypassException()
    }

    private fun safeHeaders(headers: Headers): Map<String, String> = headers
        .filter { (name, value) -> isRequestHeaderSafe(name, value) }
        .groupBy(keySelector = { (name, _) -> name }) { (_, value) -> value }
        .mapValues { it.value.firstOrNull().orEmpty() }

    private class CloudflareBypassException : Exception()

    private companion object {
        val ERROR_CODES = listOf(403, 503)
        val SERVER_CHECK = arrayOf("cloudflare-nginx", "cloudflare")
        val COOKIE_NAMES = listOf("cf_clearance")
        const val CHALLENGE_TIMEOUT_SECONDS = 30L

        // Based on IsRequestHeaderSafe in Chromium's header_util.cc; unsafe headers make WebView
        // fail with net::ERR_INVALID_ARGUMENT.
        val UNSAFE_HEADERS = setOf(
            "content-length", "host", "trailer", "te", "upgrade", "cookie2", "keep-alive",
            "transfer-encoding", "set-cookie",
        )

        fun isRequestHeaderSafe(rawName: String, rawValue: String): Boolean {
            val name = rawName.lowercase(Locale.ENGLISH)
            val value = rawValue.lowercase(Locale.ENGLISH)
            if (name in UNSAFE_HEADERS || name.startsWith("proxy-")) return false
            return !(name == "connection" && value == "upgrade")
        }
    }
}

/**
 * A page was answered with a Cloudflare challenge that the hidden WebView could not solve, typically one that
 * needs a person (a captcha or a checkbox). Solving it by hand in a visible WebView (see WebViewActivity)
 * leaves a clearance cookie that the same client then uses, so the request can simply be repeated.
 */
class CloudflareChallengeException(val url: String, cause: Throwable? = null) :
    IOException("Cloudflare challenge could not be solved for $url", cause)

/** Whether [error], or anything it was caused by, is an unsolved Cloudflare challenge. */
fun Throwable.isCloudflareChallenge(): Boolean = generateSequence(this) { it.cause }.any { it is CloudflareChallengeException }

/** The address of the unsolved challenge in [this] error, if there is one. */
fun Throwable.cloudflareChallengeUrl(): String? =
    generateSequence(this) { it.cause }.filterIsInstance<CloudflareChallengeException>().firstOrNull()?.url

/**
 * The page whose Cloudflare challenge is still unsolved, for the screens that can offer to open it in a
 * WebView. In memory only; it clears itself as soon as a request to the same site goes through.
 */
object CloudflareChallenges {
    private val _pending = kotlinx.coroutines.flow.MutableStateFlow<PendingChallenge?>(null)
    val pending: kotlinx.coroutines.flow.StateFlow<PendingChallenge?> = _pending

    /**
     * A failed request's URL together with the headers it was made with. A manual retry in a
     * visible WebView needs the *same* headers the failing request used (User-Agent, Referer, any
     * source-specific header) -- a generic set of headers for the site's home page can make
     * Cloudflare (or the origin behind it) answer this same URL completely differently, which
     * showed up as the WebView rendering the page's raw JS/JSON instead of the challenge.
     */
    data class PendingChallenge(val url: String, val headers: Map<String, String>)

    fun report(url: String, headers: Map<String, String>) {
        _pending.value = PendingChallenge(url, headers)
    }

    fun clear() {
        _pending.value = null
    }

    /** Forgets the pending challenge when it belongs to [url]'s site. */
    fun clearHost(url: String) {
        val current = _pending.value ?: return
        if (hostOf(current.url) == hostOf(url)) _pending.value = null
    }

    fun hostOf(url: String): String? = url.toHttpUrlOrNull()?.host
}

/**
 * The sites whose Anubis wall this app has met, kept across restarts: Android's cookie store cannot
 * list its cookies, so Settings > Network's reset ([app.hibiki.apk.HibikiApkPlugin.resetClearances])
 * looks for Anubis's pass on these.
 */
object AnubisHosts {
    private const val PREFS = "hibiki_anubis_hosts"
    private const val KEY = "hosts"

    fun remember(context: Context, host: String) {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val hosts = prefs.getStringSet(KEY, emptySet()).orEmpty()
        if (host !in hosts) prefs.edit().putStringSet(KEY, hosts + host).apply()
    }

    fun all(context: Context): Set<String> =
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getStringSet(KEY, emptySet()).orEmpty().toSet()
}
