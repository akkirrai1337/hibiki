// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { expect, it } from "vitest";
import { usePlaybackClock } from "./usePlaybackClock";

it("keeps the hidden clock current without rendering until the controls return", () => {
  let renders = 0;
  const clock = renderHook((visible: boolean) => {
    renders++;
    return usePlaybackClock(visible);
  }, { initialProps: false });
  const before = renders;
  const { updateTime, updateBuffered } = clock.result.current;
  act(() => {
    updateTime(45);
    updateBuffered(60);
  });
  expect(renders).toBe(before);

  clock.rerender(true);
  expect(clock.result.current).toMatchObject({ currentTime: 45, buffered: 60 });
  expect(clock.result.current.updateTime).toBe(updateTime);
  act(() => updateTime(46));
  expect(clock.result.current.currentTime).toBe(46);
  clock.unmount();
});
