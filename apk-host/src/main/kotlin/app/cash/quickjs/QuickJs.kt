package app.cash.quickjs

import eu.kanade.tachiyomi.network.JavaScriptEngine
import eu.kanade.tachiyomi.network.callBounded
import eu.kanade.tachiyomi.network.toKotlin
import org.mozilla.javascript.BaseFunction
import org.mozilla.javascript.Context
import org.mozilla.javascript.Function
import org.mozilla.javascript.NativeArray
import org.mozilla.javascript.NativeObject
import org.mozilla.javascript.RhinoException
import org.mozilla.javascript.Scriptable
import org.mozilla.javascript.ScriptableObject
import org.mozilla.javascript.Undefined
import java.io.Closeable
import java.lang.reflect.InvocationTargetException
import java.lang.reflect.Method
import java.lang.reflect.Proxy

/** What a script threw, or why it could not run. */
class QuickJsException(message: String?, cause: Throwable? = null) : RuntimeException(message, cause) {
    constructor(message: String?) : this(message, null)
}

/**
 * Cash App's QuickJS, which Aniyomi hands its extensions on Android, for the computer: the library's
 * desktop build has no Windows binary, so the same calls run on Rhino here. One instance is one global
 * scope: what a script defines is there for the next one.
 */
class QuickJs private constructor() : Closeable {
    private val scope: ScriptableObject = run { cx -> cx.initSafeStandardObjects() }

    fun evaluate(script: String): Any? = evaluate(script, "?")

    fun evaluate(script: String, fileName: String): Any? = run { cx -> result(cx.evaluateString(scope, script, fileName, 1, null)) }

    /** There is no bytecode here; execute() runs the script itself. */
    fun compile(sourceCode: String, fileName: String): ByteArray {
        run { cx -> cx.compileString(sourceCode, fileName, 1, null) }
        return sourceCode.toByteArray()
    }

    fun execute(bytecode: ByteArray): Any? = evaluate(bytecode.decodeToString())

    /** Puts an object into the global scope: the methods of `type`, callable from the scripts. */
    fun <T : Any> set(name: String, type: Class<T>, instance: T) {
        require(type.isInterface) { "Only interfaces can be bound. Received: $type" }
        run { cx ->
            val bound = cx.newObject(scope)
            for (method in type.methods) {
                method.isAccessible = true
                ScriptableObject.putProperty(bound, method.name, HostFunction(method, instance))
            }
            ScriptableObject.putProperty(scope, name, bound)
        }
    }

    /** An object of the global scope as `type`: calling its methods calls the script's functions. */
    fun <T : Any> get(name: String, type: Class<T>): T {
        require(type.isInterface) { "Only interfaces can be proxied. Received: $type" }
        val target = ScriptableObject.getProperty(scope, name) as? Scriptable ?: throw QuickJsException("A global JavaScript object called $name was not found")
        return type.cast(
            Proxy.newProxyInstance(type.classLoader, arrayOf(type)) { proxy, method, arguments ->
                when {
                    method.declaringClass != Any::class.java -> run { cx ->
                        val function = ScriptableObject.getProperty(target, method.name) as? Function ?: throw QuickJsException("$name.${method.name} is not a function")
                        converted(result(function.call(cx, scope, target, arguments.orEmpty().map { toScript(cx, scope, it) }.toTypedArray())), method.returnType)
                    }
                    method.name == "equals" -> proxy === arguments?.firstOrNull()
                    method.name == "hashCode" -> System.identityHashCode(proxy)
                    else -> "QuickJs{$name}"
                }
            },
        )
    }

    override fun close() = Unit

    private class HostFunction(private val method: Method, private val instance: Any) : BaseFunction() {
        override fun call(cx: Context, scope: Scriptable, thisObj: Scriptable?, args: Array<out Any?>): Any? {
            val arguments = method.parameterTypes.mapIndexed { index, type -> converted(result(args.getOrNull(index)), type) }
            return try {
                toScript(cx, scope, method.invoke(instance, *arguments.toTypedArray()))
            } catch (error: InvocationTargetException) {
                throw Context.throwAsScriptRuntimeEx(error.targetException)
            }
        }
    }

    companion object {
        @JvmStatic
        fun create(): QuickJs = QuickJs()

        private fun <T> run(block: (Context) -> T): T = try {
            callBounded(JavaScriptEngine.EVALUATION_TIMEOUT_MS, block)
        } catch (error: RhinoException) {
            throw QuickJsException(error.message, error)
        }

        /** As QuickJS hands values over: text, numbers, booleans, null and arrays of them. */
        private fun result(value: Any?): Any? = when (value) {
            is NativeArray -> Array(value.length.toInt()) { index -> result(value.get(index, value).takeUnless { it === Scriptable.NOT_FOUND }) }
            is NativeObject, is Function -> throw QuickJsException("Cannot marshal value ${Context.toString(value)} to Java")
            else -> toKotlin(value)
        }

        private fun toScript(cx: Context, scope: Scriptable, value: Any?): Any? = when (value) {
            null -> null
            Unit -> Undefined.instance
            is Array<*> -> cx.newArray(scope, value.map { toScript(cx, scope, it) }.toTypedArray())
            else -> value
        }

        /** Scripts know one kind of number; the method asks for a particular one. */
        private fun converted(value: Any?, type: Class<*>): Any? = when {
            value !is Number -> value
            type == Int::class.javaPrimitiveType || type == Int::class.javaObjectType -> value.toInt()
            type == Double::class.javaPrimitiveType || type == Double::class.javaObjectType -> value.toDouble()
            else -> value
        }
    }
}
