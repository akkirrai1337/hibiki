// The tallest rendition a stream of several may play. Two things set it: the quality limit, which can
// change while the episode plays, and moments nobody sees the picture (a hidden window, audio only),
// which drop it to the lightest. Kept apart, so the end of one brings back the other as it is by then.
interface Levels {
  autoLevelCapping: number;
}

const caps = new WeakMap<Levels, { limit: number; unseen: Set<string> }>();

function capsOf(hls: Levels) {
  let state = caps.get(hls);
  if (!state) caps.set(hls, (state = { limit: hls.autoLevelCapping, unseen: new Set() }));
  return state;
}

function apply(hls: Levels): void {
  const { limit, unseen } = capsOf(hls);
  hls.autoLevelCapping = unseen.size > 0 ? 0 : limit;
}

/** The quality limit's rendition; -1 for none. */
export function setLevelLimit(hls: Levels, level: number): void {
  capsOf(hls).limit = level;
  apply(hls);
}

/** Whether the picture is unseen for `reason`. */
export function setPictureUnseen(hls: Levels, reason: string, unseen: boolean): void {
  const state = capsOf(hls);
  if (unseen) state.unseen.add(reason);
  else state.unseen.delete(reason);
  apply(hls);
}
