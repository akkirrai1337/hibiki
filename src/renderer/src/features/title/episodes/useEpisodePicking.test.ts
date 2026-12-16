// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Episode } from "@shared/types";
import { useEpisodePicking } from "./useEpisodePicking";

const episodes = Array.from({ length: 6 }, (_, i) => ({ id: `e${i + 1}`, number: i + 1 }) as Episode);

function setup(downloaded: string[] = []) {
  return renderHook(() => useEpisodePicking({
    sourceId: "s", animeId: "a", requestedGroupId: "g", orderedEpisodes: episodes,
    downloads: {}, downloadedEpisodeIds: new Set(downloaded), watchedEpisodeIds: new Set(),
  }));
}
const picked = (r: ReturnType<typeof setup>) => [...r.result.current.selectedIds].sort();

describe("picking episodes by dragging", () => {
  it("opens the picker and picks every episode the drag covers, skipped ones included", () => {
    const r = setup(["e3"]);
    act(() => r.result.current.startDrag(episodes[1]));
    expect(r.result.current.selecting).toBe(true);
    act(() => r.result.current.extendDrag(episodes[4]));
    // e3 is downloaded already, so it can't be picked.
    expect(picked(r)).toEqual(["e2", "e4", "e5"]);
    // Going back over episodes puts them back as they were.
    act(() => r.result.current.extendDrag(episodes[2]));
    expect(picked(r)).toEqual(["e2"]);
  });

  it("unpicks when it starts on a picked episode, and keeps what it doesn't cover", () => {
    const r = setup();
    act(() => r.result.current.setSelecting(true));
    act(() => r.result.current.pickAll(false));
    act(() => r.result.current.startDrag(episodes[3]));
    act(() => r.result.current.extendDrag(episodes[4]));
    expect(picked(r)).toEqual(["e1", "e2", "e3", "e6"]);
  });

  it("stops at the mouse button's release", () => {
    const r = setup();
    act(() => r.result.current.startDrag(episodes[0]));
    act(() => { window.dispatchEvent(new MouseEvent("mouseup")); });
    act(() => r.result.current.extendDrag(episodes[3]));
    expect(picked(r)).toEqual(["e1"]);
  });
});
