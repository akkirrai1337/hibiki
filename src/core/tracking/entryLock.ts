// One entry on a service is written by one thing at a time: a push the app makes on its own (a
// finished episode, a category picked in the library), an edit made by hand on the Trackers screen
// or the title page, a link picked by hand. Each reads the entry, works out what to send and sends
// it inside the lock, so none of them writes over another's newer result with what it read before -
// a push reading 3 episodes, an edit saving 10, then the push sending 5, is what this rules out.
//
// Keyed by the service's title, not the source's: two titles of two sources linked to one entry
// write to the same place.
import type { TrackerId } from "@shared/types";

const locks = new Map<string, Promise<unknown>>();

export function withEntryLock<T>(tracker: TrackerId, mediaId: number, work: () => Promise<T>): Promise<T> {
  const key = `${tracker}:${mediaId}`;
  const previous = locks.get(key) ?? Promise.resolve();
  const run = previous.catch(() => undefined).then(work);
  locks.set(key, run);
  void run
    .catch(() => undefined)
    .finally(() => {
      if (locks.get(key) === run) locks.delete(key);
    });
  return run;
}
