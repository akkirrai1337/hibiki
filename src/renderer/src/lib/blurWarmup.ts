// Phone: the first frame that draws a backdrop blur of a given strength stalls the Android WebView's
// compositor for 30-90 ms (shader and scratch-texture setup), once per process. It showed as a hitch on
// the first catalog scroll, when the bar that comes back over the page (RevealOnScrollUp, xl) first
// appears, and on the first title page, whose round buttons are md.
//
// Drawing each strength once at idle after start moves that cost to where nothing is moving. The
// strips are 1 px tall, have no background and sit at the very top edge, under the status bar: a blur
// of a single row of pixels there for a few frames, which nobody can see.
// Measured on a POCO X8 Pro: first catalog scroll's worst compositor pass 29-43 ms -> 10-12 ms; first
// title page's 76-95 ms -> 57-63 ms.

/** The strengths the app draws over moving content on the phone. */
const STRENGTHS = ["backdrop-blur-md", "backdrop-blur-xl"];
const FRAMES = 6;
// Not before this long after start: earlier, the launch splash (MainActivity: its wink, then its fade)
// is still over the page, and strips drawn under it measurably did nothing.
const NOT_BEFORE_MS = 4000;

export async function warmUpBackdropBlur(canDraw = () => true): Promise<void> {
  const wait = NOT_BEFORE_MS - performance.now();
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
  if (document.hidden || !canDraw()) return;
  const strips = STRENGTHS.map((strength) => {
    const strip = document.createElement("div");
    strip.setAttribute("aria-hidden", "true");
    // The strength from the same classes the app uses, so it is exactly the blur drawn later.
    strip.className = strength;
    strip.style.cssText = "position:fixed;left:0;top:0;width:100vw;height:1px;z-index:1;pointer-events:none";
    document.body.append(strip);
    return strip;
  });
  try {
    for (let frame = 0; frame < FRAMES; frame++) await new Promise(requestAnimationFrame);
  } finally {
    for (const strip of strips) strip.remove();
  }
}
