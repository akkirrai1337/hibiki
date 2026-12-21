// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TrackingSection } from "./TrackingSection";

const api = vi.hoisted(() => ({
  sources: { list: vi.fn(async () => [{ id: "s", name: "Source" }]) },
  tracking: {
    account: vi.fn(), pushStatus: vi.fn(), retryPushes: vi.fn(async () => undefined), prepareImport: vi.fn(), applyImport: vi.fn(),
    onImportProgress: () => () => undefined, onChanged: () => () => undefined,
  },
}));
vi.mock("@/lib/hibiki", () => ({ hibiki: api }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string, values?: Record<string, unknown>) => (values?.count !== undefined ? `${key}:${values.count}` : key) }) }));

const status = { pending: 0, nextAt: null, error: null, sending: false, lastSentAt: null };
const show = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><TrackingSection /></QueryClientProvider>);

beforeEach(() => {
  vi.clearAllMocks();
  api.tracking.account.mockImplementation(async (tracker: string) => ({ tracker, configured: true, user: tracker === "mal" ? { id: 1, name: "me", avatarUrl: null } : null, needsSignIn: false, sync: true }));
  api.tracking.pushStatus.mockResolvedValue(status);
});
afterEach(cleanup);

it("says what has not reached the service and why, and tries again when told to", async () => {
  api.tracking.pushStatus.mockResolvedValue({ ...status, pending: 3, nextAt: Date.now() + 60_000, error: "TypeError: fetch failed" });
  show();
  await screen.findByText("tracking.push.waiting:3");
  expect(screen.getByText("tracking.push.offline")).toBeTruthy();
  api.tracking.pushStatus.mockResolvedValue({ ...status, lastSentAt: Date.now() });
  fireEvent.click(screen.getByText("tracking.push.retry"));
  await waitFor(() => expect(api.tracking.retryPushes).toHaveBeenCalledWith("mal"));
  await screen.findByText("tracking.push.lastSent");
  // Only for the account signed in.
  expect(new Set(api.tracking.pushStatus.mock.calls.map(([tracker]) => tracker))).toEqual(new Set(["mal"]));
});

it("imports only after what it would do was seen and agreed to", async () => {
  api.tracking.prepareImport.mockResolvedValue({ id: 5, added: ["One"], changed: [{ title: "Two", from: "watching", to: "completed" }], unchanged: 4, unmatched: [], failed: 0 });
  api.tracking.applyImport.mockResolvedValue({ added: 1, updated: 1, unmatched: [], failed: 0 });
  show();
  const from = await screen.findByText("tracking.import.fromTracker");
  await waitFor(() => expect((from as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(from);
  fireEvent.click(await screen.findByText("tracking.import.plan.added:1"));
  expect(screen.getByText("One")).toBeTruthy();
  fireEvent.click(screen.getByText("common.cancel"));
  expect(screen.queryByText("tracking.import.plan.title")).toBeNull();
  expect(api.tracking.applyImport).not.toHaveBeenCalled();

  fireEvent.click(from);
  fireEvent.click(await screen.findByText("tracking.import.action"));
  await screen.findByText("tracking.import.result");
  expect(api.tracking.applyImport).toHaveBeenCalledExactlyOnceWith(5);
});
