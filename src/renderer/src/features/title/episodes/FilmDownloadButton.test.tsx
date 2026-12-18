// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { DownloadProgress, Episode } from "@shared/types";

const downloads = vi.hoisted(() => ({ pause: vi.fn(), resume: vi.fn(), cancel: vi.fn(), remove: vi.fn(async () => {}) }));
vi.mock("@/lib/hibiki", () => ({ hibiki: { downloads } }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key.split(".").pop() }) }));

import { FilmDownloadButton } from "./FilmDownloadButton";

afterEach(() => { cleanup(); vi.clearAllMocks(); });

const film = { id: "1", number: 1, title: null } as Episode;

it.each([
  ["nothing yet", undefined, false, "downloadPicked", "", "start"],
  ["running", { status: "downloading", percent: 42 }, false, "pauseDownload · 42%", "42%", "pause"],
  ["paused", { status: "paused", percent: 42 }, false, "resumeDownload · 42%", "42%", "resume"],
  ["queued", { status: "queued" }, false, "cancelDownload", "", "cancel"],
  ["on disk", undefined, true, "removeDownload", "", "remove"],
])("a film's download button: %s", (_, download, downloaded, label, text, called) => {
  const start = vi.fn();
  const view = render(<QueryClientProvider client={new QueryClient()}>
    <FilmDownloadButton sourceId="s" animeId="a" film={film} download={download as DownloadProgress | undefined} downloaded={downloaded} onDownload={start} />
  </QueryClientProvider>);
  const button = view.getByRole("button", { name: label });
  expect(button.textContent).toBe(text);
  fireEvent.click(button);
  const actions = { start, ...downloads };
  for (const [name, action] of Object.entries(actions)) expect(action, name).toHaveBeenCalledTimes(name === called ? 1 : 0);
});
