package app.hibiki.apkhost

import eu.kanade.tachiyomi.network.NetworkFailureLog
import eu.kanade.tachiyomi.network.NetworkHelper
import eu.kanade.tachiyomi.network.interceptor.AnubisChallengeException
import eu.kanade.tachiyomi.network.interceptor.Clearances
import kotlinx.coroutines.runBlocking
import okhttp3.Request
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.json.JSONArray
import org.json.JSONObject
import java.nio.file.Files
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertTrue

/**
 * A source's failure says little about what its site answered (hdrezka's extension blamed a missing
 * sign-in for a bot check), so a failed call leaves with the last page its requests got - and a check
 * the extension hid or swallowed leaves as the check.
 */
class PageExplanationTest {
    private val host = ApkHost(Files.createTempDirectory("apk-host-pages").toFile())
    private val web = MockWebServer()

    @AfterTest
    fun stop() {
        web.shutdown()
        Clearances.clear()
    }

    private fun html(title: String) = MockResponse().setHeader("Server", "nginx").setHeader("Content-Type", "text/html; charset=utf-8")
        .setBody("<html><head><title>$title</title></head><body>…</body></html>")

    private fun get(path: String) = NetworkHelper.instance().client.newCall(Request.Builder().url(web.url(path)).build()).execute().close()

    private fun pageOf(message: String?): JSONObject {
        val marker = " [hibiki-page:"
        assertTrue(message != null && marker in message, message)
        return JSONObject(message.substringAfter(marker).removeSuffix("]"))
    }

    @Test
    fun `a failure carries the title and status of the last page the source's requests got`() {
        web.enqueue(html("Проверяем, что вы не бот!"))
        web.start()
        val error = assertFailsWith<Exception> {
            runBlocking<Unit> {
                NetworkFailureLog.explaining {
                    get("/films/1.html")
                    throw Exception("Страница просмотра не открылась — возможно, требуется вход.")
                }
            }
        }
        assertTrue(error.message!!.startsWith("Страница просмотра не открылась"))
        val page = pageOf(error.message)
        assertEquals("Проверяем, что вы не бот!", page.getString("title"))
        assertEquals(200, page.getInt("status"))
        assertEquals(web.url("/films/1.html").toString(), page.getString("url"))
    }

    @Test
    fun `an error page without a title still tells its status, and a failure with no request is left alone`() {
        web.enqueue(MockResponse().setResponseCode(403).setHeader("Content-Type", "application/json").setBody("{}"))
        web.start()
        val refused = assertFailsWith<Exception> { runBlocking<Unit> { NetworkFailureLog.explaining { get("/ajax"); throw Exception("x") } } }
        pageOf(refused.message).let { assertEquals(403, it.getInt("status")); assertTrue(it.isNull("title")) }
        val untouched = assertFailsWith<Exception> { runBlocking<Unit> { NetworkFailureLog.explaining { throw Exception("no request was made") } } }
        assertEquals("no request was made", untouched.message)
    }

    @Test
    fun `a check an extension hid behind its own wording comes out as the check`() {
        val wall = """<!doctype html><title>Проверяем, что вы не бот!</title><script id="anubis_challenge" type="application/json">{}</script>"""
        web.enqueue(MockResponse().setHeader("Content-Type", "text/html").setBody(wall))
        web.start()
        assertFailsWith<AnubisChallengeException> {
            runBlocking<Unit> {
                NetworkFailureLog.explaining {
                    try { get("/films/1.html") } catch (error: Exception) { throw Exception("Страница просмотра не открылась", error) }
                }
            }
        }
    }

    @Test
    fun `a check an extension swallowed into an empty answer is not an empty answer`() {
        val wall = """<!doctype html><script id="anubis_challenge" type="application/json">{}</script>"""
        web.enqueue(MockResponse().setHeader("Content-Type", "text/html").setBody(wall))
        web.enqueue(html("Fine"))
        web.start()
        assertFailsWith<AnubisChallengeException> {
            // The type is spelled out: inside assertFailsWith the lambda would otherwise be taken for a Unit one.
            runBlocking { NetworkFailureLog.explaining<JSONArray> { runCatching { get("/search") }; JSONArray() } }
        }
        // An empty answer after a clean request is just an empty answer.
        runBlocking { NetworkFailureLog.explaining { get("/search"); JSONArray() } }.let { assertEquals(0, it.length()) }
    }
}
