// @vitest-environment jsdom
import { cleanup, render, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { ProfilePage } from "./profile";

const api = vi.hoisted(() => ({
  library: { list: async () => [] },
  xp: { list: async () => [] },
  progress: { listDailyActivity: async () => [], listForStats: vi.fn() },
  ratings: { list: vi.fn() },
}));
vi.mock("@/lib/hibiki", () => ({ hibiki: api }));
vi.mock("@/stores/uiStore", () => ({ useUiStore: (select: (state: object) => unknown) => select({ profileCelebratedStreak: 0 }) }));
vi.mock("@/lib/mobile", () => ({ isMobile: true }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: "en" } }) }));
vi.mock("@/features/profile/MobileProfileLayout", () => ({
  MobileProfileLayout: ({ watchStyle }: { watchStyle: React.ReactNode }) => <><h1>Profile</h1>{watchStyle}</>,
}));
vi.mock("@/components/WatchStyle", () => ({ WatchStyleCard: () => <section>Stats</section> }));

afterEach(cleanup);

it("waits for the watch style history to show the profile whole, reading it once", async () => {
  let finish!: (rows: never[]) => void;
  api.progress.listForStats.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  api.ratings.list.mockResolvedValueOnce([]);
  const client = new QueryClient();
  const view = render(<QueryClientProvider client={client}><ProfilePage /></QueryClientProvider>);
  await waitFor(() => expect(api.progress.listForStats).toHaveBeenCalledOnce());
  expect(view.queryByText("Profile")).toBeNull();
  finish([]);
  await view.findByText("Profile");
  expect(view.getByText("Stats")).toBeTruthy();
  expect(api.progress.listForStats).toHaveBeenCalledOnce();
});
