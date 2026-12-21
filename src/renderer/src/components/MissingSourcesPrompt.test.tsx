// @vitest-environment jsdom
// A backup holds no sources: the window that offers them opens at the start after a restore.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MissingSourcesPrompt, offerMissingSourcesAfterRestart } from "./MissingSourcesPrompt";

const api = vi.hoisted(() => ({ sync: { onChanged: () => () => undefined }, sources: { missingSources: vi.fn(), install: vi.fn() } }));
vi.mock("@/lib/hibiki", () => ({ hibiki: api }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("@/components/Modal", () => ({ Modal: ({ children }: { children: React.ReactNode }) => <div role="dialog">{children}</div> }));

const available = [{ extension: { id: "apk:one", name: "One", lang: "en" }, repositoryUrl: "r" }];
const start = () => render(<QueryClientProvider client={new QueryClient()}><MissingSourcesPrompt /></QueryClientProvider>);
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

beforeEach(() => { localStorage.clear(); api.sources.missingSources.mockReset(); });
afterEach(cleanup);

it("stays closed at an ordinary start", async () => {
  api.sources.missingSources.mockResolvedValue({ available, unavailable: [] });
  start();
  await settle();
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("waits for the network after a restore, then offers the sources", async () => {
  offerMissingSourcesAfterRestart();
  api.sources.missingSources.mockResolvedValue({ available: [], unavailable: ["apk:one"] });
  start();
  await settle();
  expect(screen.queryByRole("dialog")).toBeNull();
  cleanup();

  api.sources.missingSources.mockResolvedValue({ available, unavailable: [] });
  start();
  await waitFor(() => expect(screen.getByRole("dialog").textContent).toContain("One"));
});
