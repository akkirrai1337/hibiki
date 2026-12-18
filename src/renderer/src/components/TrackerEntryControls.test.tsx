// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useTrackerSaveErrorStore } from "@/stores/trackerSaveErrorStore";
import { TrackerEntryControls } from "./TrackerEntryControls";
import { TrackerSaveErrorToast } from "./TrackerSaveErrorToast";

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string, values?: Record<string, unknown>) => (values?.name ? `${key}:${values.name}` : key) }) }));

const slot = document.createElement("span");
const entry = { status: "watching" as const, progress: 3, score: null };

function controls(save: () => Promise<unknown>) {
  const client = new QueryClient();
  return render(
    <QueryClientProvider client={client}>
      <TrackerEntryControls tracker="mal" entry={entry} episodes={26} save={save} stateSlot={slot} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.useFakeTimers();
  useTrackerSaveErrorStore.setState({ queue: [] });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it("batches relative presses and cancels opposite presses", async () => {
  const save = vi.fn(async () => {});
  controls(save);
  const more = screen.getByLabelText("trackers.episodeMore");
  const less = screen.getByLabelText("trackers.episodeLess");
  fireEvent.click(more);
  fireEvent.click(less);
  await act(async () => { await vi.advanceTimersByTimeAsync(800); });
  expect(save).not.toHaveBeenCalled();
  fireEvent.click(less);
  fireEvent.click(less);
  await act(async () => { await vi.advanceTimersByTimeAsync(800); });
  expect(save).toHaveBeenCalledWith({ progressDelta: -2 });
});

it("reports a save that fails after the card was closed", async () => {
  const save = vi.fn(async () => { throw new Error("socket hang up"); });
  const { unmount } = controls(save);
  fireEvent.click(screen.getByLabelText("trackers.episodeMore"));
  unmount();
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  expect(save).toHaveBeenCalledWith({ progressDelta: 1 });
  expect(useTrackerSaveErrorStore.getState().queue).toMatchObject([{ tracker: "mal", message: "socket hang up" }]);

  render(<TrackerSaveErrorToast />);
  expect(screen.getByRole("alert").textContent).toContain("trackers.notSavedTo:MyAnimeList");
  expect(screen.getByRole("alert").textContent).toContain("socket hang up");
});

it("keeps a failure on an open card to the card itself", async () => {
  const save = vi.fn(async () => { throw new Error("socket hang up"); });
  controls(save);
  fireEvent.click(screen.getByText("trackers.status.completed"));
  await act(async () => { await vi.runAllTimersAsync(); });
  expect(save).toHaveBeenCalled();
  expect(slot.textContent).toBe("trackers.saveFailed");
  expect(useTrackerSaveErrorStore.getState().queue).toEqual([]);
});

it("sends a dragged slider once, after it is let go", async () => {
  const save = vi.fn(async () => {});
  controls(save);
  const slider = screen.getByRole("slider");
  fireEvent.pointerDown(slider);
  fireEvent.change(slider, { target: { value: "9" } });
  await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
  fireEvent.change(slider, { target: { value: "15" } });
  expect(save).not.toHaveBeenCalled();
  fireEvent.pointerUp(slider);
  await act(async () => { await vi.advanceTimersByTimeAsync(800); });
  expect(save).toHaveBeenCalledTimes(1);
  expect(save).toHaveBeenCalledWith({ progressDelta: 12 });
});

it("sends nothing for a slider brought back to where it was", async () => {
  const save = vi.fn(async () => {});
  controls(save);
  const slider = screen.getByRole("slider");
  fireEvent.pointerDown(slider);
  fireEvent.change(slider, { target: { value: "9" } });
  fireEvent.change(slider, { target: { value: "3" } });
  fireEvent.pointerUp(slider);
  await act(async () => { await vi.advanceTimersByTimeAsync(800); });
  expect(save).not.toHaveBeenCalled();
});
