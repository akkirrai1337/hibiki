package app.hibiki;

import android.net.Uri;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeWebViewClient;

/**
 * Three jobs on top of Capacitor's client:
 *  - serves /_hibiki/stream (the header-injecting stream proxy for the player);
 *  - serves /_hibiki/image, APK sources' pictures (see apk/ApkImageProxy);
 *  - every other picture from the web, with the Referer its own site would send (see WebImageProxy).
 * Runs on WebView's IO threads, so blocking here (network) is allowed.
 */
public class HibikiWebViewClient extends BridgeWebViewClient {

    private final Bridge bridge;

    public HibikiWebViewClient(Bridge bridge) {
        super(bridge);
        this.bridge = bridge;
    }

    @Override
    public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
        Uri url = request.getUrl();
        boolean local = bridge.getHost().equals(url.getHost());
        String path = url.getPath() == null ? "" : url.getPath();
        if (local && path.startsWith("/_hibiki/stream")) return StreamProxy.handle(request);
        if (local && path.equals(app.hibiki.apk.ApkImageProxy.PATH)) return app.hibiki.apk.ApkImageProxy.INSTANCE.handle(request);
        if (!local && WebImageProxy.INSTANCE.accepts(request)) {
            WebResourceResponse image = WebImageProxy.INSTANCE.handle(request);
            if (image != null) return image;
        }

        return super.shouldInterceptRequest(view, request);
    }

    /**
     * The WebView asks here for a proxy's login as well as a site's: an HTTP(S) proxy from Settings > Network
     * is answered with its own login (ProxyConfig.webViewLogin), only for the proxy's host and only once,
     * so a wrong password ends in the proxy's error instead of a loop. Everything else is Capacitor's.
     */
    @Override
    public void onReceivedHttpAuthRequest(WebView view, android.webkit.HttpAuthHandler handler, String host, String realm) {
        String[] login = ProxyConfig.INSTANCE.webViewLogin(host);
        if (login != null && handler.useHttpAuthUsernamePassword()) {
            handler.proceed(login[0], login[1]);
            return;
        }
        super.onReceivedHttpAuthRequest(view, handler, host, realm);
    }
}
