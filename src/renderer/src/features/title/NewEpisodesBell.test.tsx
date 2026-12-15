// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const api = vi.hoisted(() => ({
  getBell: vi.fn(async () => "auto"),
  setBell: vi.fn(async () => {}),
  notify: vi.fn(),
  ensurePermission: vi.fn<() => Promise<boolean>>(),
  openNotificationSettings: vi.fn(async () => {}),
}));
vi.mock("@/lib/hibiki", () => ({ hibiki: { newEpisodes: api } }));
vi.mock("@/lib/siteNotifications", () => ({ useNotifyingAccount: () => null }));
vi.mock("@/lib/newEpisodes", () => ({ useNewEpisodesPrefs: (pick: (s: { enabled: boolean }) => unknown) => pick({ enabled: true }) }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

import { NewEpisodesBell } from "./NewEpisodesBell";

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

async function switchOn() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NewEpisodesBell sourceId="s" animeId="a" groupId={null} ongoing inWatching={false} variant="floating" />
    </QueryClientProvider>,
  );
  fireEvent.click(await screen.findByLabelText("newEpisodes.bellOn"));
}

it("waits for the answer to the system's request and says nothing once it is allowed", async () => {
  let answer!: (allowed: boolean) => void;
  api.ensurePermission.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
  await switchOn();
  await waitFor(() => expect(api.ensurePermission).toHaveBeenCalled());
  expect(screen.queryByText("newEpisodes.blocked.title")).toBeNull();
  answer(true);
  await waitFor(() => expect(api.setBell).toHaveBeenCalledWith("s", "a", "on"));
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(screen.queryByText("newEpisodes.blocked.title")).toBeNull();
});

it("points to the phone's settings once notifications were refused", async () => {
  api.ensurePermission.mockResolvedValue(false);
  await switchOn();
  fireEvent.click(await screen.findByText("newEpisodes.blocked.open"));
  expect(api.openNotificationSettings).toHaveBeenCalled();
});
