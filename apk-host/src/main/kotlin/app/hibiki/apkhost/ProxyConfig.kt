package app.hibiki.apkhost

import okhttp3.Authenticator
import okhttp3.Credentials
import java.io.IOException
import java.net.InetSocketAddress
import java.net.Proxy
import java.net.ProxySelector
import java.net.SocketAddress
import java.net.URI

/**
 * The proxy Settings > Network names, for every request the host makes. OkHttp reads the JVM's default
 * [ProxySelector] when a client is built, so one that answers from [current] is installed at start-up
 * ([install]) and a change takes effect on the next connection without rebuilding any client.
 *
 * The address is the application's own form: `http://host:port`, `https://host:port` or `socks5://host:port`,
 * with an optional `user:password@` before the host; "" is a direct connection.
 */
object ProxyConfig {
    private class Endpoint(val proxy: Proxy, val username: String, val password: String)

    @Volatile
    private var current: Endpoint? = null

    fun set(address: String) {
        current = parse(address.trim())
    }

    private fun parse(address: String): Endpoint? {
        if (address.isEmpty()) return null
        val uri = runCatching { URI(address) }.getOrNull() ?: return null
        val host = uri.host ?: return null
        val port = uri.port
        if (port !in 1..65535) return null
        val type = when (uri.scheme?.lowercase()) {
            "http", "https" -> Proxy.Type.HTTP
            "socks5", "socks" -> Proxy.Type.SOCKS
            else -> return null
        }
        val login = uri.rawUserInfo?.split(':', limit = 2).orEmpty()
        fun decode(value: String?) = value?.let { java.net.URLDecoder.decode(it.replace("+", "%2B"), "UTF-8") }.orEmpty()
        return Endpoint(Proxy(type, InetSocketAddress.createUnresolved(host, port)), decode(login.getOrNull(0)), decode(login.getOrNull(1)))
    }

    /** Installed once, before any client is built. */
    fun install() {
        ProxySelector.setDefault(object : ProxySelector() {
            override fun select(uri: URI?): List<Proxy> {
                val endpoint = current ?: return listOf(Proxy.NO_PROXY)
                // The machine itself is never sent through a proxy (the host's own server, a local resolver).
                if (uri?.host.let { it == "localhost" || it == "127.0.0.1" || it == "::1" || it == "[::1]" }) return listOf(Proxy.NO_PROXY)
                return listOf(endpoint.proxy)
            }

            override fun connectFailed(uri: URI?, sa: SocketAddress?, ioe: IOException?) = Unit
        })
        // A SOCKS5 proxy asks for its login through the JVM's own authenticator, not OkHttp's.
        java.net.Authenticator.setDefault(object : java.net.Authenticator() {
            override fun getPasswordAuthentication(): java.net.PasswordAuthentication? {
                val endpoint = current ?: return null
                if (endpoint.username.isEmpty() || requestingProtocol?.startsWith("SOCKS") != true) return null
                return java.net.PasswordAuthentication(endpoint.username, endpoint.password.toCharArray())
            }
        })
    }

    /** Answers an HTTP proxy's 407 with the login from the address. */
    val authenticator = Authenticator { _, response ->
        val endpoint = current
        if (endpoint == null || endpoint.username.isEmpty() || response.request.header("Proxy-Authorization") != null) null
        else response.request.newBuilder().header("Proxy-Authorization", Credentials.basic(endpoint.username, endpoint.password)).build()
    }
}
