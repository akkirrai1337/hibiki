// Start one import at a time, leaving a rendering opportunity between chunks.
export function idleQueue(tasks: (() => Promise<unknown>)[]) {
  let stopped = false;
  let cancel = () => {};
  let index = 0;
  function schedule() {
    if (stopped || index === tasks.length) return;
    const run = async () => {
      if (stopped) return;
      try {
        await tasks[index++]();
      } catch {
        // Navigation can retry a failed preload.
      }
      schedule();
    };
    if (window.requestIdleCallback) {
      // WebView can withhold idle callbacks throughout the splash. Half a second per
      // chunk left Settings and the blur warm-up competing with the first navigation.
      const id = window.requestIdleCallback(run, { timeout: 120 });
      cancel = () => window.cancelIdleCallback(id);
    } else {
      const id = window.setTimeout(run, 50);
      cancel = () => window.clearTimeout(id);
    }
  }
  schedule();
  return () => { stopped = true; cancel(); };
}
