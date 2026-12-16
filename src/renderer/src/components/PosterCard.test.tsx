// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("@/lib/mobile", () => ({ isMobile: true }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("mounts the poster preview only when the phone has a hovering input", async () => {
  const media = Object.assign(new EventTarget(), { matches: false });
  vi.stubGlobal("matchMedia", () => media);
  const { PosterCard } = await import("./AnimeCard");
  const view = render(<PosterCard title="Sample" description="Preview" meta="TV" progress={20} />);
  expect(view.queryByText("Preview")).toBeNull();
  expect(view.getByText("Sample")).toBeTruthy();
  expect(view.getByText("TV")).toBeTruthy();
  act(() => {
    media.matches = true;
    media.dispatchEvent(new Event("change"));
  });
  expect(view.getByText("Preview")).toBeTruthy();
});
