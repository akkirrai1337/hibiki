// @vitest-environment jsdom
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { useContinueWatching } from "./continueWatching";

const api = vi.hoisted(() => ({
  progress: { listRecent: vi.fn(async () => [{ sourceId: "a", titleId: "1" }]) },
  sources: { cachedTitles: vi.fn(async () => ({})), getById: vi.fn(async () => ({ id: "1" })) },
}));
vi.mock("./hibiki", () => ({ hibiki: api }));
afterEach(cleanup);

it("skips progress and metadata until the home shelf can be shown", async () => {
  const client = new QueryClient();
  const hook = renderHook((enabled: boolean) => useContinueWatching(undefined, enabled), {
    initialProps: false,
    wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  });
  expect(api.progress.listRecent).not.toHaveBeenCalled();
  expect(api.sources.cachedTitles).not.toHaveBeenCalled();
  hook.rerender(true);
  await waitFor(() => expect(hook.result.current.slots[0]?.anime?.id).toBe("1"));
  hook.rerender(false);
  expect(hook.result.current.slots).toEqual([]);
  expect(hook.result.current.hasHistory).toBe(false);
  hook.rerender(true);
  expect(hook.result.current.hasHistory).toBe(true);
  expect(api.sources.getById).toHaveBeenCalledTimes(1);
});
