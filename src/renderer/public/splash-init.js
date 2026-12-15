// The static #splash placeholder: its window buttons, for as long as it is up, and its end - faded out
// and removed once React has actually painted something into #root, instead of leaving it up on a timer
// that could outlast or cut off real content.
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

  var observer = new MutationObserver(function () {
    if (root.childNodes.length === 0) return;
    splash.classList.add("hidden");
    observer.disconnect();
    setTimeout(function () {
      splash.remove();
    }, 300);
  });
  observer.observe(root, { childList: true });
})();
