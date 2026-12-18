// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const tracking = vi.hoisted(() => ({ account: vi.fn(), getLink: vi.fn(), editLinked: vi.fn(), removeFromList: vi.fn() }));
vi.mock("@/lib/hibiki", () => ({ hibiki: { tracking } }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string, values?: Record<string, unknown>) => (values?.name ? `${key}:${values.name}` : key) }) }));

import { TrackerLinkButton } from "./TrackerLinkButton";

const link = (tracker: string) => ({
  tracker, sourceId: "s", animeId: "1", linkedBy: "auto",
  media: { id: 1, title: `Title on ${tracker}`, url: `https://${tracker}`, episodes: 12 },
  entry: { status: "watching", progress: 3, favourite: false, score: null },
});
let signedIn: string[] = [];
beforeEach(() => {
  tracking.account.mockImplementation(async (tracker: string) => (signedIn.includes(tracker) ? { configured: true, sync: true, user: { id: 7, name: "me" } } : { configured: true, sync: false, user: null }));
  tracking.getLink.mockImplementation(async (tracker: string) => link(tracker));
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

async function openDialog() {
  render(<QueryClientProvider client={new QueryClient()}><TrackerLinkButton sourceId="s" animeId="1" searchName="x" inLibrary={false} /></QueryClientProvider>);
  fireEvent.click(await screen.findByRole("button", { name: /3\/12/ }));
}

it("names the one service in the heading, without tabs", async () => {
  signedIn = ["mal"];
  await openDialog();
  expect(screen.getByRole("heading").textContent).toBe("MyAnimeList");
  expect(screen.queryByRole("tablist")).toBeNull();
  expect(screen.queryByLabelText("tracking.link.remove")).toBeNull();
});

it("shows one service at a time and sends what was pressed before leaving its tab", async () => {
  signedIn = ["anilist", "mal"];
  tracking.editLinked.mockResolvedValue(link("anilist"));
  await openDialog();
  expect(screen.getByText("Title on anilist")).toBeTruthy();
  fireEvent.click(screen.getByLabelText("trackers.episodeMore"));
  fireEvent.click(screen.getByRole("tab", { name: "MyAnimeList" }));
  expect(screen.getByText("Title on mal")).toBeTruthy();
  expect(screen.queryByText("Title on anilist")).toBeNull();
  expect(tracking.editLinked).toHaveBeenCalledWith("anilist", "s", "1", { progressDelta: 1, expectedUserId: 7, expectedMediaId: 1 });
});

it("asks before taking a title off the list", async () => {
  signedIn = ["anilist"];
  await openDialog();
  fireEvent.click(screen.getByLabelText("tracking.link.remove"));
  expect(tracking.removeFromList).not.toHaveBeenCalled();
  expect(screen.getByText("tracking.link.removeConfirm")).toBeTruthy();
});
