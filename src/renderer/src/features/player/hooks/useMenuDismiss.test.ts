// @vitest-environment jsdom
// Pins the settings menu and the episode list closing on a press outside them.
import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useMenuDismiss } from "./useMenuDismiss";

vi.mock("@/lib/mobile", () => ({ useBackHandler: vi.fn() }));

afterEach(() => cleanup());

function setup(open: { settings: boolean; episodes: boolean }) {
  const settings = document.createElement("div");
  const episodes = document.createElement("div");
  document.body.append(settings, episodes);
  const setSettingsOpen = vi.fn();
  const setEpisodeListOpen = vi.fn();
  const hideTimerRef = { current: setTimeout(() => undefined, 10_000) as ReturnType<typeof setTimeout> | null };
  const clear = vi.spyOn(globalThis, "clearTimeout");
  renderHook(() => useMenuDismiss({
    settingsOpen: open.settings, setSettingsOpen, settingsRef: { current: settings },
    episodeListOpen: open.episodes, setEpisodeListOpen, episodeListRef: { current: episodes }, hideTimerRef,
  }));
  return { settings, episodes, setSettingsOpen, setEpisodeListOpen, clear };
}

const press = (target: Element) => target.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));

describe("useMenuDismiss", () => {
  it("closes the open settings menu on a press outside it, not inside", () => {
    const { settings, setSettingsOpen, setEpisodeListOpen, clear } = setup({ settings: true, episodes: false });
    expect(clear).toHaveBeenCalled();
    press(settings);
    expect(setSettingsOpen).not.toHaveBeenCalled();
    press(document.body);
    expect(setSettingsOpen).toHaveBeenCalledWith(false);
    expect(setEpisodeListOpen).not.toHaveBeenCalled();
  });

  it("closes the open episode list on a press outside it", () => {
    const { episodes, setEpisodeListOpen } = setup({ settings: false, episodes: true });
    press(episodes);
    expect(setEpisodeListOpen).not.toHaveBeenCalled();
    press(document.body);
    expect(setEpisodeListOpen).toHaveBeenCalledWith(false);
  });

  it("listens to nothing while both are closed", () => {
    const { setSettingsOpen, setEpisodeListOpen } = setup({ settings: false, episodes: false });
    press(document.body);
    expect(setSettingsOpen).not.toHaveBeenCalled();
    expect(setEpisodeListOpen).not.toHaveBeenCalled();
  });
});
