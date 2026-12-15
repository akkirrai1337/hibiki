// The static #splash placeholder: its window buttons, for as long as it is up, and its end. Once React
// has actually painted something into #root the cat winks (index.html) and the splash fades out: the first
// screen goes on loading its data under it meanwhile.
(function () {
  var splash = document.getElementById("splash");
  var root = document.getElementById("root");

  // What TitleBar.tsx does once it is there. macOS has its own buttons over the bar, and moves and zooms
  // the window from it by itself.
  var host = window.hibiki;
  var bar = document.getElementById("splash-bar");
  if (host && host.window) {
    if (host.platform === "darwin") bar.classList.add("mac");
    else {
      bar.addEventListener("mousedown", function (event) {
        if (event.target === bar) host.window.unmaximizeForDrag(event.screenX);
      });
      bar.addEventListener("dblclick", function (event) {
        if (event.target === bar) host.window.toggleMaximize();
      });
    }
    bar.querySelectorAll("button").forEach(function (button) {
      button.addEventListener("click", function () { host.window[button.dataset.window](); });
    });
  }

  // The wink is over after a second; the rest is the cat looking on before it goes.
  var LOOK_MS = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 1300;
  var observer = new MutationObserver(function () {
    if (root.childNodes.length === 0) return;
    observer.disconnect();
    splash.classList.add("wink");
    setTimeout(function () {
      splash.classList.add("hidden");
      setTimeout(function () { splash.remove(); }, 300);
    }, LOOK_MS);
  });
  observer.observe(root, { childList: true });
})();
