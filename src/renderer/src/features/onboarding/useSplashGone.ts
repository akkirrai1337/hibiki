// Whether the boot splash (index.html's #splash, ended by splash-init.js) has started to leave. The app's
// first screen is painted under it a second or so before it goes, so an opening played at mount would be
// over before anyone sees it: the welcome holds its entrance until this turns true.
import { useEffect, useState } from "react";

function splashGone(): boolean {
  const splash = document.getElementById("splash");
  return !splash || splash.classList.contains("hidden");
}

export function useSplashGone(): boolean {
  const [gone, setGone] = useState(splashGone);
  useEffect(() => {
    if (gone) return;
    const splash = document.getElementById("splash");
    if (!splash) { setGone(true); return; }
    const observer = new MutationObserver(() => { if (splashGone()) setGone(true); });
    observer.observe(splash, { attributes: true, attributeFilter: ["class"] });
    // Removal without the class (a script change) must not leave the welcome blank.
    const removal = new MutationObserver(() => { if (splashGone()) setGone(true); });
    if (splash.parentNode) removal.observe(splash.parentNode, { childList: true });
    return () => { observer.disconnect(); removal.disconnect(); };
  }, [gone]);
  return gone;
}
