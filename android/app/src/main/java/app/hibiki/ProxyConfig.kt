package app.hibiki

import okhttp3.Authenticator
import okhttp3.Credentials
import java.io.IOException
import java.net.InetSocketAddress
import java.net.Proxy
import java.net.ProxySelector
import java.net.SocketAddress
import java.net.URI

/**
 * The proxy Settings > Network names, for every request OkHttp makes here. Each client is given
 * [selector] and [authenticator], which answer from [current], so a change takes effect on the next
 * connection without rebuilding any client; [install] adds the JVM's authenticator a SOCKS5 login needs.
 *
 * The address is the application's own form: `http://host:port`, `https://host:port` or `socks5://host:port`,
 * with an optional `user:password@` before the host; "" is a direct connection.
 */
object ProxyConfig {
    private class Endpoint(val proxy: Proxy, val https: Boolean, val username: String, val password: String)

    @Volatile
    private var current: Endpoint? = null

    fun set(address: String) {
        current = parse(address.trim())
    }

    /**
     * `scheme://host:port` for the WebView's own proxy override, or null when there is none or the WebView
     * cannot use it: Chromium has no SOCKS5 login. An HTTP(S) proxy's login is answered in
     * HibikiWebViewClient.onReceivedHttpAuthRequest, from [webViewLogin].
     */
    fun webViewRule(): String? {
        val endpoint = current ?: return null
        if (endpoint.proxy.type() == Proxy.Type.SOCKS && endpoint.username.isNotEmpty()) return null
        val address = endpoint.proxy.address() as InetSocketAddress
        val scheme = if (endpoint.proxy.type() == Proxy.Type.SOCKS) "socks5" else if (endpoint.https) "https" else "http"
        return "$scheme://${address.hostString}:${address.port}"
    }

    /** The login for the WebView's proxy challenge from [host], or null when [host] is not the HTTP(S) proxy or it has none: never sent to any other site. */
    fun webViewLogin(host: String?): Array<String>? {
        val endpoint = current ?: return null
        if (endpoint.proxy.type() != Proxy.Type.HTTP || endpoint.username.isEmpty()) return null
        val address = endpoint.proxy.address() as InetSocketAddress
        if (host == null || !host.removePrefix("[").removeSuffix("]").equals(address.hostString.removePrefix("[").removeSuffix("]"), ignoreCase = true)) return null
        return arrayOf(endpoint.username, endpoint.password)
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
        return Endpoint(Proxy(type, InetSocketAddress.createUnresolved(host, port)), uri.scheme.equals("https", ignoreCase = true), decode(login.getOrNull(0)), decode(login.getOrNull(1)))
    }

    @JvmField
    val selector: ProxySelector = object : ProxySelector() {
        override fun select(uri: URI?): List<Proxy> {
            val endpoint = current ?: return listOf(Proxy.NO_PROXY)
            // The machine itself is never sent through a proxy.
            if (uri?.host.let { it == "localhost" || it == "127.0.0.1" || it == "::1" || it == "[::1]" }) return listOf(Proxy.NO_PROXY)
            return listOf(endpoint.proxy)
        }

        override fun connectFailed(uri: URI?, sa: SocketAddress?, ioe: IOException?) = Unit
    }

    /** Once, at start-up. */
    fun install() {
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
    @JvmField
    val authenticator = Authenticator { _, response ->
        val endpoint = current
        if (endpoint == null || endpoint.username.isEmpty() || response.request.header("Proxy-Authorization") != null) null
        else response.request.newBuilder().header("Proxy-Authorization", Credentials.basic(endpoint.username, endpoint.password)).build()
    }
}
