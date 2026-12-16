package eu.kanade.tachiyomi.network

import androidx.test.platform.app.InstrumentationRegistry
import app.cash.quickjs.QuickJs
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class JavaScriptEngineTest {
    private val engine = JavaScriptEngine(InstrumentationRegistry.getInstrumentation().targetContext)

    interface Greeting {
        fun greet(name: String): String
    }

    @Test
    fun supportsExtensionsCallingQuickJsDirectly() {
        QuickJs.create().use { js ->
            js.set("host", Greeting::class.java, object : Greeting {
                override fun greet(name: String) = "hello $name"
            })
            js.evaluate("var api = { greet: function(name) { return host.greet(name); } };")
            assertEquals("hello world", js.get("api", Greeting::class.java).greet("world"))
            assertEquals(42, js.execute(js.compile("6 * 7", "test.js")))
        }
    }

    @Test
    fun evaluatesSourceScriptsAndIsolatesCalls() = runBlocking {
        assertEquals("серия 2", engine.evaluate<String>(
            """globalThis.title = 'серия'; [title, JSON.parse('{"episode":2}').episode].join(' ')"""
        ))
        assertEquals("undefined", engine.evaluate<String>("typeof globalThis.title"))
        assertEquals(42, engine.evaluate<Int>("6 * 7"))
        assertEquals(true, engine.evaluate<Boolean>("2 > 1"))
        assertNull(engine.evaluate<Any?>("null"))
    }

    @Test
    fun scriptErrorsDoNotBreakTheNextCall() = runBlocking {
        val error = runCatching { engine.evaluate<Any?>("throw new Error('bad script')") }.exceptionOrNull()
        assertTrue(error?.message.orEmpty().contains("bad script"))
        assertEquals("ok", engine.evaluate<String>("'ok'"))
    }
}
