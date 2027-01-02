// @vitest-environment jsdom
import { QueryClient, QueryClientProvider, onlineManager } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { dismissedVersion, useUpdateFlow, useUpdateStatus } from "@/lib/appUpdate";
import { MobileUpdateSheet } from "./MobileUpdateSheet";
import { UpdateButton } from "./UpdateButton";

const fake = vi.hoisted(() => ({
  autoUpdate: false,
  updates: {
    onProgress: () => () => {},
    check: vi.fn(async () => null),
    downloadAndInstall: vi.fn(() => new Promise<void>(() => {})),
  },
}));
vi.mock("@/lib/hibiki", () => ({ hibiki: { updates: fake.updates, app: { getVersion: async () => "1.0.0" } } }));
vi.mock("@/lib/log", () => ({ log: { info: vi.fn(), error: vi.fn() } }));
vi.mock("@/stores/uiStore", () => ({ useUiStore: () => fake.autoUpdate }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("./ReleaseNotes", () => ({ ReleaseNotes: () => null }));
vi.mock("./BottomSheet", () => ({ BottomSheet: ({ open, footer }: { open: boolean; footer: ReactNode }) => open ? footer : null }));

let client: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;

beforeEach(() => {
  vi.clearAllMocks();
  fake.autoUpdate = false;
  client = new QueryClient();
  useUpdateFlow.setState({ sheetOpen: false, phase: { kind: "idle" } });
});
afterEach(() => {
  cleanup();
  client.clear();
  onlineManager.setOnline(true);
  localStorage.removeItem("hibiki-update-dismissed");
  vi.useRealTimers();
});

it("allows a manual retry when the first check rejects", async () => {
  fake.updates.check.mockRejectedValueOnce(new Error("offline"));
  const { result } = renderHook(() => useUpdateStatus(), { wrapper });
  await waitFor(() => expect(result.current.failed).toBe(true));
  result.current.retry();
  await waitFor(() => expect(result.current.text).toBe("update.settingsLatest"));
  expect(fake.updates.check).toHaveBeenCalledTimes(2);
});

it("does not claim the latest version while offline before the first check", () => {
  onlineManager.setOnline(false);
  const { result } = renderHook(() => useUpdateStatus(), { wrapper });
  expect(fake.updates.check).not.toHaveBeenCalled();
  expect(result.current.text).not.toBe("update.settingsLatest");
});

it("respects Later when the sheet was opened from settings before the launch prompt", async () => {
  vi.useFakeTimers();
  client.setQueryData(["appUpdate"], { version: "2.0.0", kind: "apk", sizeBytes: 1000 });
  const view = render(<MobileUpdateSheet suppressed={false} />, { wrapper });
  await act(async () => useUpdateFlow.getState().openSheet());
  fireEvent.click(view.getByText("update.later"));
  expect(dismissedVersion()).toBe("2.0.0");
  expect(useUpdateFlow.getState().sheetOpen).toBe(false);
  await act(async () => { await vi.advanceTimersByTimeAsync(1300); });
  expect(useUpdateFlow.getState().sheetOpen).toBe(false);
});

it("does not start a second desktop download when auto-update is enabled during a manual download", () => {
  client.setQueryData(["appUpdate"], { version: "2.0.0", kind: "installer", sizeBytes: 1000 });
  const view = render(<UpdateButton />, { wrapper });
  fireEvent.click(view.getByText("update.button"));
  fireEvent.click(view.getByText("update.download"));
  expect(fake.updates.downloadAndInstall).toHaveBeenCalledOnce();
  fake.autoUpdate = true;
  view.rerender(<UpdateButton />);
  expect(fake.updates.downloadAndInstall).toHaveBeenCalledOnce();
});
