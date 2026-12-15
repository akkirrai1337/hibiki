// How many modal layers (bottom sheets, dialogs) are open right now.
//
// The phone's tab bar and other page chrome subscribe to this: while a sheet is up, they are not
// part of the page - no showing through the scrim, and no taps landing on them from under it.
// A counter, not a boolean: one sheet can open another.
import { useSyncExternalStore } from "react";

let count = 0;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** True while any overlay is open. */
export function useOverlayOpen(): boolean {
  return useSyncExternalStore(subscribe, () => count > 0);
}

/** Registers one open overlay; the returned function releases it (safe to call twice). */
export function pushOverlay(): () => void {
  count++;
  emit();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    count = Math.max(0, count - 1);
    emit();
  };
}
