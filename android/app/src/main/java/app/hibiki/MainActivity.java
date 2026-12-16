package app.hibiki;

import android.animation.ValueAnimator;
import android.content.res.Configuration;
import android.graphics.drawable.Animatable;
import android.graphics.drawable.Drawable;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.view.ViewGroup;
import android.widget.ImageView;
import androidx.activity.EdgeToEdge;
import androidx.activity.OnBackPressedCallback;
import androidx.core.content.ContextCompat;
import androidx.core.splashscreen.SplashScreen;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    /** Longest the launch splash waits for the page, should it never say it has drawn. */
    private static final long SPLASH_TIMEOUT_MS = 10_000;

    /** The wink (splash_wink) takes a second; the rest is the cat looking on before the splash fades. */
    private static final long SPLASH_WINK_MS = 1_300;

    private static final long REDRAW_AGAIN_MS = 400;

    private final Handler redrawHandler = new Handler(Looper.getMainLooper());
    private volatile boolean pageDrawn = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // The launch theme's cat (splash_mark) stays up until the page has drawn its first
        // screen (hideSplash, called through HibikiApp), then winks and fades out like the page's own #splash.
        SplashScreen splash = SplashScreen.installSplashScreen(this);
        splash.setKeepOnScreenCondition(() -> !pageDrawn);
        splash.setOnExitAnimationListener(provider -> {
            View view = provider.getView();
            winkOver(view, delay -> view.animate().alpha(0f).setStartDelay(delay).setDuration(250).withEndAction(provider::remove).start());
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
        bridge.getWebView().getSettings().setCacheMode(android.webkit.WebSettings.LOAD_DEFAULT);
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
        leaveFieldWithoutKeyboard();
        super.onPause();
    }

    /**
     * A text field keeps its focus when the keyboard is put away, and for a focused field the keyboard opens
     * again on coming back to the app. Put away before leaving, it stays away: the field lets the focus go.
     * Left with the keyboard open, the app comes back with it open.
     */
    private void leaveFieldWithoutKeyboard() {
        if (bridge == null) return;
        WindowInsetsCompat insets = ViewCompat.getRootWindowInsets(getWindow().getDecorView());
        if (insets != null && insets.isVisible(WindowInsetsCompat.Type.ime())) return;
        bridge.getWebView().evaluateJavascript(
            "(() => { const field = document.activeElement; if (field && field.matches('input, textarea')) field.blur(); })()", null);
    }

    /**
     * Plays splash_wink in place of the splash's own icon, which only knows its waiting loop: a picture of
     * the whole splash, its canvas the same size and in the same place, so the cat does not move. From
     * Android 12 the system's icon is a surface of its own above the whole window - it would show on top of
     * the winking cat and not fade with the splash - so it is hidden, once the picture has been drawn under it.
     *
     * @param started told, as the wink starts, how long the splash should stay
     */
    private void winkOver(View splash, LongConsumer started) {
        Drawable wink = ContextCompat.getDrawable(this, R.drawable.splash_wink);
        if (!(splash instanceof ViewGroup) || !(wink instanceof Animatable) || !animationsOn()) {
            started.accept(0);
            return;
        }
        ViewGroup parent = (ViewGroup) splash;
        ImageView cover = new ImageView(this);
        cover.setBackgroundColor(ContextCompat.getColor(this, R.color.splash_background));
        cover.setScaleType(ImageView.ScaleType.CENTER);
        cover.setImageDrawable(wink);
        parent.addView(cover, new ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        // The first of these runs before the frame that draws the picture, the second after it.
        cover.postOnAnimation(() -> cover.postOnAnimation(() -> {
            for (int i = 0; i < parent.getChildCount(); i++) {
                if (parent.getChildAt(i) != cover) parent.getChildAt(i).setVisibility(View.INVISIBLE);
            }
            ((Animatable) wink).start();
            started.accept(SPLASH_WINK_MS);
        }));
    }

    private interface LongConsumer {
        void accept(long value);
    }

    /** Off in the phone's accessibility settings: the splash then just fades. */
    private static boolean animationsOn() {
        return Build.VERSION.SDK_INT < Build.VERSION_CODES.O || ValueAnimator.areAnimatorsEnabled();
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
