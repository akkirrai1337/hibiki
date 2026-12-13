package eu.kanade.tachiyomi.network.interceptor

import okhttp3.Response
import java.io.IOException

/**
 * Anubis, a proof-of-work wall some sites (hdrezka's mirrors among them) put in front of browsers.
 * It answers a browser User-Agent with 200 and a page of its own ("Проверяем, что вы не бот!"),
 * which a source would otherwise parse as the site's - hdrezka took that heading for the title's
 * name and then found no player on it. Recognised here, for the Android build and the desktop APK
 * host alike (apk-host compiles this file too); the application then offers its check window
 * (core/extensions/cloudflare.ts), which passes the wall by itself and leaves Anubis's auth cookie.
 */
object AnubisWall {
    /** The wall is a few kilobytes; a page of the site's own is not read past the first part. */
    private const val PEEK_BYTES = 64L * 1024

    // The challenge rides in a JSON script element of this id on every Anubis version since 1.x.
    private val MARKER = Regex("""id=["']anubis_challenge["']""", RegexOption.IGNORE_CASE)

    /** Whether [response] is Anubis's wall rather than the page asked for. Leaves the body readable. */
    fun isChallenge(response: Response): Boolean {
        if (response.header("Content-Type")?.contains("html", ignoreCase = true) != true) return false
        // A source's own interceptor, closer to the network, may already have read and closed the body.
        val html = runCatching { response.peekBody(PEEK_BYTES).string() }.getOrNull() ?: return false
        return MARKER.containsMatchIn(html)
    }

    /** The pass a solved wall leaves: `techaro.lol-anubis-auth-…`, older versions `within.website-x-cmd-anubis-auth`. */
    fun isAuthCookie(name: String): Boolean = "anubis-auth" in name

    /** The names of Anubis's pass cookies in a `Cookie` header (as CookieManager.getCookie gives it). */
    fun authCookieNames(cookieHeader: String?): List<String> =
        cookieHeader.orEmpty().split(';').map { it.substringBefore('=').trim() }.filter { it.isNotEmpty() && isAuthCookie(it) }.distinct()
}

/**
 * A page was answered with Anubis's wall. The message is a contract, like Cloudflare's: the
 * application reads the address out of it (challengeUrlInError in core/extensions/cloudflare.ts) and
 * offers the check.
 */
class AnubisChallengeException(val url: String) : IOException("Anubis challenge could not be solved for $url")
