// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { PageActiveContext } from "./mobile";
import { MobileHero } from "@/components/MobileHero";
import { BannerMedia } from "@/features/profile/banner";

vi.mock("@/lib/hibiki", () => ({ hibiki: {}, profileBannerUrl: (path: string) => path }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("pauses the carousel on hidden pages and resumes without skipping slides", () => {
  vi.useFakeTimers();
  const slides = ["A", "B"].map(title => ({ key: title, sourceId: "s", title, action: null }));
  const screen = (active: boolean) => <PageActiveContext.Provider value={active}>
    <MobileHero slides={slides} label="label" sourceName="source" />
  </PageActiveContext.Provider>;
  const view = render(screen(true));
  view.rerender(screen(false));
  act(() => { vi.advanceTimersByTime(21000); });
  expect(view.getByRole("heading").textContent).toBe("A");
  view.rerender(screen(true));
  act(() => { vi.advanceTimersByTime(7000); });
  expect(view.getByRole("heading").textContent).toBe("B");
});

it("plays a banner only when its page and document are both visible", () => {
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
  const pause = vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
  const screen = (active: boolean) => <PageActiveContext.Provider value={active}>
    <BannerMedia filename="banner.mp4" />
  </PageActiveContext.Provider>;
  const view = render(screen(false));
  expect(play).not.toHaveBeenCalled();
  view.rerender(screen(true));
  expect(play).toHaveBeenCalledTimes(1);
  hidden.mockReturnValue(true);
  act(() => { document.dispatchEvent(new Event("visibilitychange")); });
  expect(pause).toHaveBeenCalledTimes(1);
  view.rerender(screen(false));
  hidden.mockReturnValue(false);
  act(() => { document.dispatchEvent(new Event("visibilitychange")); });
  expect(play).toHaveBeenCalledTimes(1);
  view.rerender(screen(true));
  expect(play).toHaveBeenCalledTimes(2);
  view.unmount();
  expect(pause).toHaveBeenCalledTimes(2);
});
