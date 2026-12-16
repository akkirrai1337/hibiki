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
      const id = window.requestIdleCallback(run, { timeout: 500 });
      cancel = () => window.cancelIdleCallback(id);
    } else {
      const id = window.setTimeout(run, 50);
      cancel = () => window.clearTimeout(id);
    }
  }
  schedule();
  return () => { stopped = true; cancel(); };
}
