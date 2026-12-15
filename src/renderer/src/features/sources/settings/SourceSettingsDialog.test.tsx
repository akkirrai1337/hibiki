// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { SourceSetting } from "@shared/types";

vi.mock("react-i18next", () => ({
  initReactI18next: { type: "3rdParty", init: () => {} },
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: "en" } }),
}));

const stored: Record<string, string> = { hosters: '["1","3"]' };
vi.mock("@/lib/hibiki", () => ({
  hibiki: {
    sources: {
      settings: {
        read: async () => ({ ...stored }),
        write: async (_source: string, key: string, value: string) => void (stored[key] = value),
      },
    },
  },
}));

import { ValueRow } from "./SourceSettingsDialog";

afterEach(cleanup);

it("a setting with several choices adds and removes one at a time", async () => {
  const row: SourceSetting = {
    key: "hosters", type: "MULTI_SELECT", title: "Hosters", default: "[]",
    options: [{ id: "1", title: "One" }, { id: "2", title: "Two" }, { id: "3", title: "Three" }],
  };
  render(<QueryClientProvider client={new QueryClient()}><ValueRow sourceId="apk:1" row={row} /></QueryClientProvider>);
  const pressed = (name: string) => screen.getByRole("button", { name }).getAttribute("aria-pressed");
  await waitFor(() => expect(pressed("One")).toBe("true"));
  expect(pressed("Two")).toBe("false");

  fireEvent.click(screen.getByRole("button", { name: "Two" }));
  await waitFor(() => expect(pressed("Two")).toBe("true"));
  expect(stored.hosters).toBe('["1","3","2"]');

  await waitFor(() => expect((screen.getByRole("button", { name: "One" }) as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(screen.getByRole("button", { name: "One" }));
  await waitFor(() => expect(pressed("One")).toBe("false"));
  expect(stored.hosters).toBe('["3","2"]');
});
