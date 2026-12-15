package app.hibiki;

import android.content.res.Configuration;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import androidx.activity.EdgeToEdge;
import androidx.activity.OnBackPressedCallback;
import androidx.core.splashscreen.SplashScreen;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    /** Longest the launch splash waits for the page, should it never say it has drawn. */
    private static final long SPLASH_TIMEOUT_MS = 10_000;

    private static final long REDRAW_AGAIN_MS = 400;

    private final Handler redrawHandler = new Handler(Looper.getMainLooper());
    private volatile boolean pageDrawn = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // The launch theme's pulsing dot (splash_dot) stays up until the page has drawn its first
        // screen (hideSplash, called through HibikiApp), then fades out like the page's own #splash.
        SplashScreen splash = SplashScreen.installSplashScreen(this);
        splash.setKeepOnScreenCondition(() -> !pageDrawn);
        splash.setOnExitAnimationListener(provider -> {
            View view = provider.getView();
            view.animate().alpha(0f).setDuration(250).withEndAction(provider::remove).start();
        });
        new Handler(Looper.getMainLooper()).postDelayed(this::hideSplash, SPLASH_TIMEOUT_MS);
        registerPlugin(HibikiNetPlugin.class);
        registerPlugin(HibikiBrowserPlugin.class);
        registerPlugin(HibikiFilesPlugin.class);
        registerPlugin(HibikiDbPlugin.class);
        registerPlugin(HibikiSecurePlugin.class);
        registerPlugin(HibikiDownloadsPlugin.class);
        registerPlugin(HibikiResolverPlugin.class);
        registerPlugin(HibikiAppPlugin.class);
        registerPlugin(HibikiSyncPlugin.class);
        registerPlugin(app.hibiki.apk.HibikiApkPlugin.class);
        super.onCreate(savedInstanceState);
        // The page draws under the status and navigation bars and pads itself by the safe-area
        // insets (Capacitor's SystemBars passes them through for viewport-fit=cover). Only after
        // super.onCreate(): that is where BridgeActivity switches to its NoActionBar theme, and
        // touching the window before it builds the decor with the launch theme's action bar.
        EdgeToEdge.enable(this);
        // Capacitor builds its own client and starts loading during super.onCreate(). Swap in ours
        // and load again, so every request from the first page on goes through it.
        bridge.setWebViewClient(new HibikiWebViewClient(bridge));
        bridge.reload();
        // Back belongs to the page: it closes whatever sheet is open, steps back through the app's own
        // history, and only on the first screen asks HibikiApp to leave. Pages HibikiBrowser shows on
        // top register their own callbacks later, so those take Back first.
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                bridge.triggerWindowJSEvent("hibikiback");
            }
        });
    }

    /**
     * Back on screen, the WebView can come up with nothing drawn (the bare background) until a touch
     * makes the page draw again. So it is asked to draw at once, and once more a moment later in case
     * its surface was not ready yet. The page does its half on "hibikiresume" (see bootstrap.ts).
     */
    @Override
    public void onResume() {
        super.onResume();
        redrawPage();
        redrawHandler.postDelayed(this::redrawPage, REDRAW_AGAIN_MS);
    }

    @Override
    public void onPause() {
        redrawHandler.removeCallbacksAndMessages(null);
        super.onPause();
    }

    private void redrawPage() {
        if (bridge == null || !pageDrawn) return;
        bridge.getWebView().invalidate();
        bridge.triggerWindowJSEvent("hibikiresume");
    }

    /** The page has drawn its first screen: let the launch splash go. */
    public void hideSplash() {
        pageDrawn = true;
    }

    /** The player shows only its picture while in the small window (see HibikiAppPlugin's PiP). */
    @Override
    public void onPictureInPictureModeChanged(boolean isInPictureInPictureMode, Configuration newConfig) {
        super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig);
        if (bridge != null) bridge.triggerWindowJSEvent("hibikipip", "{ \"active\": " + isInPictureInPictureMode + " }");
    }
}
