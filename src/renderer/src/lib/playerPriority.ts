// Whether the player is short of video right now: episode downloads then step aside for it (lib/networkSync.ts
// hands this to core, api/downloads.ts stops and requeues them) and go on once it has enough again.
let needed = false;
const listeners = new Set<() => void>();

export function playerNeedsNetwork(): boolean {
  return needed;
}

export function setPlayerNeedsNetwork(next: boolean): void {
  if (next === needed) return;
  needed = next;
  for (const listener of listeners) listener();
}

export function subscribePlayerPriority(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Less than this left to play: the player is short. */
const SHORT_SECONDS = 5;
/** This much again: it has enough - well apart, so downloads do not stop and start at every segment. */
const ENOUGH_SECONDS = 15;

/** The verdict after a look at the buffer: `aheadSeconds` left to play, of `targetSeconds` it keeps at most. */
export function needsNetwork(wasNeeded: boolean, aheadSeconds: number, targetSeconds: number): boolean {
  if (!wasNeeded) return aheadSeconds < SHORT_SECONDS;
  return aheadSeconds < Math.min(ENOUGH_SECONDS, targetSeconds * 0.7);
}
