// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { TrackerId } from "@shared/types";
import { TRACKING_KEY, useTrackingRefresh } from "./tracking";

const onChanged = vi.hoisted(() => vi.fn<(listener: (tracker: TrackerId) => void) => () => void>());
vi.mock("@/lib/hibiki", () => ({ hibiki: { tracking: { onChanged } } }));

it("invalidates only the changed service and unsubscribes on unmount", () => {
  const client = new QueryClient();
  const unsubscribe = vi.fn();
  onChanged.mockReturnValue(unsubscribe);
  const keys = [
    [TRACKING_KEY, "mal", "list"],
    [TRACKING_KEY, "mal", "link", "source", "1"],
    [TRACKING_KEY, "shikimori", "list"],
    [TRACKING_KEY, "anilist", "account"],
  ];
  for (const key of keys) client.setQueryData(key, {});
  const { unmount } = renderHook(useTrackingRefresh, {
    wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  });
  onChanged.mock.calls[0][0]("mal");
  expect(keys.map((key) => client.getQueryState(key)?.isInvalidated)).toEqual([true, true, false, false]);
  unmount();
  expect(unsubscribe).toHaveBeenCalledOnce();
  client.clear();
});
