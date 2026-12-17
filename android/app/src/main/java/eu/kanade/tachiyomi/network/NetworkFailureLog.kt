package eu.kanade.tachiyomi.network

import app.hibiki.apk.ApkSourceException
import eu.kanade.tachiyomi.network.interceptor.AnubisChallengeException
import eu.kanade.tachiyomi.network.interceptor.CloudflareChallengeException
import kotlinx.coroutines.CancellationException
import okhttp3.Interceptor
import okhttp3.Response
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.net.SocketTimeoutException
import java.net.UnknownHostException
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ConcurrentLinkedDeque
import javax.net.ssl.SSLException

/**
 * A short memory of what went wrong on the extension network client.
 *
 * Extensions routinely catch every failure of a request and just return an empty list, so "no
 * videos" arrives without a cause. Recording failures at the client lets the host say why: a host that
 * does not resolve, a timeout, a blocked (403) or broken (5xx) endpoint.
 */
internal object NetworkFailureLog {
    data class Failure(val atMs: Long, val host: String, val reason: String)

    private const val MAX_ENTRIES = 60
    private val entries = ConcurrentLinkedDeque<Failure>()

    fun record(host: String, reason: String) {
        entries.addLast(Failure(System.currentTimeMillis(), host, reason))
        while (entries.size > MAX_ENTRIES) entries.pollFirst()
    }

    /** Distinct failures recorded since [sinceMs], oldest first. */
    fun since(sinceMs: Long): List<Failure> =
        entries.filter { it.atMs >= sinceMs }.distinctBy { it.host to it.reason }

    /** "host: reason" pairs joined for a message, at most [limit] of them. */
    fun summary(sinceMs: Long, limit: Int = 3): String? =
        since(sinceMs).takeIf { it.isNotEmpty() }
            ?.take(limit)
            ?.joinToString("; ") { "${it.host}: ${it.reason}" }

    // --- the pages the client was answered with ------------------------------------------------------
    // A failure's own text says little about what the site actually returned: hdrezka's extension blamed
    // "a missing sign-in" for a bot check, and an extension that swallows its errors says nothing at all.
    // The last page (an HTML answer, or any 4xx/5xx) lets the application show what came back and offer
    // to open the site (core/extensions/runtime.ts, siteCheckError in shared/cloudflare.ts).

    data class Page(val seq: Long, val url: String, val status: Int, val title: String?)

    private const val MAX_PAGES = 30
    private val pages = ConcurrentLinkedDeque<Page>()
    private val challenges = ConcurrentLinkedDeque<Pair<Long, Throwable>>()

    // What a call saw is told from what came before by this counter, not the clock: two quick calls can
    // start within the same millisecond.
    private val clock = java.util.concurrent.atomic.AtomicLong()

    /** A point in the record: pages and checks recorded after it belong to whoever took it. */
    fun mark(): Long = clock.get()

    fun recordPage(url: String, status: Int, title: String?) {
        pages.addLast(Page(clock.incrementAndGet(), url, status, title))
        while (pages.size > MAX_PAGES) pages.pollFirst()
    }

    fun recordChallenge(error: Throwable) {
        challenges.addLast(clock.incrementAndGet() to error)
        while (challenges.size > MAX_ENTRIES) challenges.pollFirst()
    }

    fun lastPage(since: Long): Page? = pages.lastOrNull { it.seq > since }

    /** A check the client met after [since], which the extension may have swallowed. */
    fun lastChallenge(since: Long): Throwable? = challenges.lastOrNull { it.first > since }?.second

    private val TITLE = Regex("<title[^>]*>([^<]{0,160})", RegexOption.IGNORE_CASE)

    internal fun titleOf(html: String): String? =
        TITLE.find(html)?.groupValues?.get(1)?.replace(Regex("\\s+"), " ")?.trim()?.takeIf { it.isNotEmpty() }

    /** Marks the end of an error's own text: what follows is the page the source's last request got. */
    private const val PAGE_MARKER = " [hibiki-page:"

    fun withPage(message: String, page: Page): String =
        message + PAGE_MARKER + JSONObject().put("url", page.url).put("status", page.status).put("title", page.title ?: JSONObject.NULL) + "]"

    /**
     * Runs one call of a source. What goes wrong comes out as the application can use it: a check the
     * extension hid behind its own wording (or swallowed into an empty answer) as the check itself, any
     * other failure with the last page the source's requests got.
     */
    suspend fun <T> explaining(block: suspend () -> T): T {
        val startedAt = mark()
        val result = try {
            block()
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Throwable) {
            challengeIn(error)?.let { throw it }
            if (error.message?.contains(PAGE_MARKER) == true) throw error
            val page = lastPage(startedAt) ?: throw error
            throw ApkSourceException(withPage(error.message ?: error.javaClass.simpleName, page), error)
        }
        val empty = (result is JSONArray && result.length() == 0) || (result is JSONObject && result.optJSONArray("items")?.length() == 0)
        if (empty) lastChallenge(startedAt)?.let { throw it }
        return result
    }

    private fun challengeIn(error: Throwable): Throwable? =
        generateSequence(error) { it.cause }.firstOrNull { it is CloudflareChallengeException || it is AnubisChallengeException }

    fun describe(error: IOException): String = when (error) {
        is UnknownHostException -> "cannot resolve host"
        is SocketTimeoutException -> "timed out"
        is SSLException -> "TLS error"
        else -> error.javaClass.simpleName
    }
}

/**
 * Records failed requests (network errors and HTTP 4xx/5xx) without changing what the caller sees, and backs
 * off a host for a while after it answers with a 429.
 *
 * A rate limit is per host, not per video/episode: the extension's own retry (a different episode, a
 * different title) hits the exact same host again seconds later and gets 429'd again, since nothing told it
 * the host was still cooling down. This turned "kwik.cx" into a recurring failure across unrelated titles in
 * the same session instead of a one-off. Short-circuiting repeat requests to that host during its backoff
 * window - instead of sending them and getting another 429 - stops that pile-on.
 */
internal class FailureRecordingInterceptor : Interceptor {
    override fun intercept(chain: Interceptor.Chain): Response {
        val host = chain.request().url.host
        val backoffUntil = rateLimitedUntilMs[host]
        if (backoffUntil != null) {
            if (System.currentTimeMillis() < backoffUntil) {
                NetworkFailureLog.record(host, "HTTP 429 (backing off)")
                throw IOException("$host is rate-limited, not retrying yet")
            }
            rateLimitedUntilMs.remove(host, backoffUntil)
        }
        val response = try {
            chain.proceed(chain.request())
        } catch (error: IOException) {
            NetworkFailureLog.record(host, NetworkFailureLog.describe(error))
            if (error is CloudflareChallengeException || error is AnubisChallengeException) NetworkFailureLog.recordChallenge(error)
            throw error
        }
        if (response.code == 429) {
            val retryAfterSeconds = response.header("Retry-After")?.toLongOrNull()
            val backoffMs = ((retryAfterSeconds ?: DEFAULT_BACKOFF_SECONDS) * 1000L)
                .coerceIn(MIN_BACKOFF_MS, MAX_BACKOFF_MS)
            rateLimitedUntilMs[host] = System.currentTimeMillis() + backoffMs
        }
        if (response.code >= 400) NetworkFailureLog.record(host, "HTTP ${response.code}")
        val html = response.header("Content-Type")?.contains("html", ignoreCase = true) == true
        if (html || response.code >= 400) {
            // Read from a copy, so the caller still gets the whole body.
            val title = if (html) runCatching { NetworkFailureLog.titleOf(response.peekBody(TITLE_PEEK_BYTES).string()) }.getOrNull() else null
            NetworkFailureLog.recordPage(response.request.url.toString(), response.code, title)
        }
        return response
    }

    private companion object {
        val rateLimitedUntilMs = ConcurrentHashMap<String, Long>()
        const val TITLE_PEEK_BYTES = 32L * 1024
        const val DEFAULT_BACKOFF_SECONDS = 20L
        const val MIN_BACKOFF_MS = 5_000L
        const val MAX_BACKOFF_MS = 5 * 60_000L
    }
}
