package app.hibiki.apkhost

import eu.kanade.tachiyomi.network.NetworkHelper
import eu.kanade.tachiyomi.network.interceptor.AnubisChallengeException
import eu.kanade.tachiyomi.network.interceptor.AnubisWall
import eu.kanade.tachiyomi.network.interceptor.CloudflareChallengeException
import eu.kanade.tachiyomi.network.interceptor.Clearances
import okhttp3.Request
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import java.nio.file.Files
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertTrue

/**
 * A Cloudflare check is not passed by this process: it recognises the wall, reports it in words the
 * application understands, and takes the clearance the person earns in the application's window.
 */
class ClearanceTest {
    private val dir = Files.createTempDirectory("apk-host-clearance").toFile()
    private val host = ApkHost(dir)
    private val web = MockWebServer()

    @AfterTest
    fun stop() {
        web.shutdown()
        Clearances.clear()
        android.webkit.CookieManager.getInstance().removeAllCookies(null)
    }

    private val wall = """<html><body><h1 id="challenge-error-title">Just a moment</h1><div id="challenge-error-text">Enable JavaScript</div></body></html>"""

    private fun cloudflare(code: Int, body: String) = MockResponse().setResponseCode(code).setHeader("Server", "cloudflare").setBody(body)

    @Test
    fun `a challenge page becomes the error the application looks for`() {
        web.enqueue(cloudflare(403, wall))
        web.start()
        val url = web.url("/anime").toString()
        val error = assertFailsWith<CloudflareChallengeException> {
            NetworkHelper.instance().client.newCall(Request.Builder().url(url).build()).execute()
        }
        assertEquals(url, error.url)
        // core/extensions/cloudflare.ts reads the address out of exactly this sentence.
        assertEquals("Cloudflare challenge could not be solved for $url", error.message)
    }

    // Trimmed from hdrezka.me's answer to a browser User-Agent: 200 from nginx, Anubis v1.27.
    private val anubisWall = """<!doctype html><html lang="ru"><head><title>Проверяем, что вы не бот!</title><script id="anubis_version" type="application/json">"v1.27.0"</script><script id="anubis_challenge" type="application/json">{"rules":{"algorithm":"fast","difficulty":2}}</script></head><body><h1 id="title">Проверяем, что вы не бот!</h1></body></html>"""

    @Test
    fun `Anubis's wall becomes the error the application looks for instead of a page for the source to parse`() {
        web.enqueue(MockResponse().setHeader("Server", "nginx").setHeader("Content-Type", "text/html; charset=utf-8").setBody(anubisWall))
        web.enqueue(MockResponse().setHeader("Content-Type", "text/html; charset=utf-8").setBody("<html><h1 class=\"b-post__title\">Фильм</h1></html>"))
        web.enqueue(MockResponse().setHeader("Content-Type", "application/json").setBody("""{"id":"anubis_challenge"}"""))
        web.start()
        val client = NetworkHelper.instance().client
        val url = web.url("/films/1.html").toString()
        val error = assertFailsWith<AnubisChallengeException> { client.newCall(Request.Builder().url(url).build()).execute() }
        assertEquals("Anubis challenge could not be solved for $url", error.message)
        // The site's own pages, and anything that is not a page, pass untouched.
        client.newCall(Request.Builder().url(url).build()).execute().use { assertEquals(200, it.code) }
        client.newCall(Request.Builder().url(url).build()).execute().use { assertEquals(200, it.code) }
    }

    @Test
    fun `Anubis's wall is read through gzip, as hdrezka sends it even to a client that did not ask`() {
        val gzipped = okio.Buffer().also { buffer -> okio.GzipSink(buffer).use { sink -> okio.Buffer().writeUtf8(anubisWall).let { sink.write(it, it.size) } } }
        web.enqueue(MockResponse().setHeader("Server", "nginx").setHeader("Content-Type", "text/html; charset=utf-8").setHeader("Content-Encoding", "gzip").setBody(gzipped))
        web.start()
        assertFailsWith<AnubisChallengeException> { NetworkHelper.instance().client.newCall(Request.Builder().url(web.url("/films/1.html")).build()).execute() }
    }

    @Test
    fun `Cloudflare's own header is enough to take an answer for its challenge, whatever its body`() {
        web.enqueue(MockResponse().setResponseCode(403).setHeader("Server", "cloudflare").setHeader("cf-mitigated", "challenge").setHeader("Content-Type", "application/json").setBody("{}"))
        web.enqueue(MockResponse().setResponseCode(403).setHeader("Server", "cloudflare").setHeader("Content-Type", "application/json").setBody("{}"))
        web.start()
        val client = NetworkHelper.instance().client
        assertFailsWith<CloudflareChallengeException> { client.newCall(Request.Builder().url(web.url("/ajax")).build()).execute() }
        // The same refusal without the header is just a refusal.
        client.newCall(Request.Builder().url(web.url("/ajax")).build()).execute().use { assertEquals(403, it.code) }
    }

    @Test
    fun `Anubis's pass cookies are told apart from the site's own and from its short-lived verification cookie`() {
        val header = "PHPSESSID=1; techaro.lol-anubis-auth-d82da6a5=jwt; techaro.lol-anubis-cookie-verification-d82da6a5=x; within.website-x-cmd-anubis-auth=old"
        assertEquals(listOf("techaro.lol-anubis-auth-d82da6a5", "within.website-x-cmd-anubis-auth"), AnubisWall.authCookieNames(header))
        assertEquals(emptyList(), AnubisWall.authCookieNames(null))
    }

    @Test
    fun `a compressed or chunked challenge page is read without the body being found closed`() {
        val gzipped = okio.Buffer().also { buffer -> okio.GzipSink(buffer).use { sink -> okio.Buffer().writeUtf8(wall).let { sink.write(it, it.size) } } }
        web.enqueue(MockResponse().setResponseCode(403).setHeader("Server", "cloudflare").setHeader("Content-Encoding", "gzip").setBody(gzipped))
        web.enqueue(MockResponse().setResponseCode(503).setHeader("Server", "cloudflare").setChunkedBody(wall, 7))
        web.enqueue(MockResponse().setResponseCode(403).setHeader("Server", "cloudflare"))
        web.start()
        val client = NetworkHelper.instance().client
        repeat(2) {
            assertFailsWith<CloudflareChallengeException> { client.newCall(Request.Builder().url(web.url("/x")).build()).execute() }
        }
        // An empty answer is just a refusal, not a challenge.
        client.newCall(Request.Builder().url(web.url("/x")).build()).execute().use { assertEquals(403, it.code) }
    }

    @Test
    fun `a body an inner interceptor already closed is not taken for a challenge and does not crash`() {
        web.enqueue(cloudflare(403, wall))
        web.start()
        // How a source's own interceptor looks from outside: it sits closer to the network and consumed the body.
        val client = NetworkHelper.instance().client.newBuilder()
            .addInterceptor { chain -> chain.proceed(chain.request()).also { it.body.string() } }
            .build()
        client.newCall(Request.Builder().url(web.url("/x")).build()).execute().use { assertEquals(403, it.code) }
    }

    @Test
    fun `a plain refusal or an ordinary page is left alone`() {
        web.enqueue(cloudflare(403, "<html><body>Sorry, you have been blocked</body></html>"))
        web.enqueue(MockResponse().setResponseCode(403).setHeader("Server", "nginx").setBody(wall))
        web.enqueue(cloudflare(200, "<html>fine</html>"))
        web.start()
        val client = NetworkHelper.instance().client
        for (expected in listOf(403, 403, 200)) {
            client.newCall(Request.Builder().url(web.url("/x")).build()).execute().use { assertEquals(expected, it.code) }
        }
    }

    @Test
    fun `a clearance puts its cookies and user agent on the next requests`() {
        web.enqueue(MockResponse().setBody("ok"))
        web.start()
        val url = web.url("/anime").toString()
        host.applyClearance(url, "Mozilla/5.0 TestBrowser", mapOf("cf_clearance" to "abc123", "__cf_bm" to "zzz"))
        NetworkHelper.instance().client.newCall(Request.Builder().url(url).header("User-Agent", "SourceDefault/1.0").build()).execute().close()
        val sent = web.takeRequest()
        assertEquals("Mozilla/5.0 TestBrowser", sent.getHeader("User-Agent"), "the clearance is bound to the browser that earned it")
        val cookie = sent.getHeader("Cookie").orEmpty()
        assertTrue("cf_clearance=abc123" in cookie && "__cf_bm=zzz" in cookie, cookie)
    }

    @Test
    fun `a clearance reaches the site's subdomains and no other site`() {
        assertEquals("UA", run { Clearances.remember("https://example.com/", "UA"); Clearances.userAgentFor("www.example.com") })
        assertEquals("UA", Clearances.userAgentFor("example.com"))
        assertEquals(null, Clearances.userAgentFor("example.org"))
        assertEquals(null, Clearances.userAgentFor("com"))
    }

    @Test
    fun `resetting drops the clearances and only the checks' cookies`() {
        val url = "https://example.com/"
        host.applyClearance(url, "UA", mapOf("cf_clearance" to "a", "__cf_bm" to "b", "techaro.lol-anubis-auth-d82da6a5" to "jwt"))
        android.webkit.CookieManager.getInstance().setCookie(url, "session=keep; Path=/")
        host.resetClearances()
        assertEquals("session=keep", android.webkit.CookieManager.getInstance().getCookie(url))
        assertEquals(null, Clearances.userAgentFor("example.com"))
    }

    @Test
    fun `an address that is not a web address is refused`() {
        assertFailsWith<IllegalArgumentException> { host.applyClearance("not a url", "UA", mapOf("a" to "b")) }
    }
}
