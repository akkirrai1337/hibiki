// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import type { AnimeTitle } from "@shared/types";
import type { TitleSupplement } from "@shared/mergeTitle";
import { useFilledTitle } from "./titleSupplements";

const { titleSupplements } = vi.hoisted(() => ({ titleSupplements: vi.fn() }));
vi.mock("@/lib/hibiki", () => ({ hibiki: { sources: { titleSupplements } } }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("shows the source's card at once, fills it when the answer comes, and never with another title's", async () => {
  const answers = new Map<string, (value: TitleSupplement[]) => void>();
  titleSupplements.mockImplementation((_source: string, id: string) => new Promise((resolve) => answers.set(id, resolve)));
  let shown: AnimeTitle | undefined;
  function Page({ anime }: { anime: AnimeTitle }): ReactNode {
    shown = useFilledTitle(anime.sourceId, anime.id, anime, "1");
    return null;
  }
  const client = new QueryClient();
  const root = createRoot(document.createElement("div"));
  const render = (anime: AnimeTitle) => act(async () => root.render(<QueryClientProvider client={client}><Page anime={anime} /></QueryClientProvider>));
  const answer = (id: string, value: TitleSupplement[]) => act(async () => {
    answers.get(id)!(value);
    await vi.waitFor(() => expect(client.getQueryData(["title-supplements", "apk:1", id, "1"])).toEqual(value));
  });
  const first: AnimeTitle = { id: "1", sourceId: "apk:1", year: 2020 };
  const second: AnimeTitle = { id: "2", sourceId: "apk:1" };

  await render(first);
  expect(shown).toBe(first);
  await render(second);
  await answer("1", [{ type: "movie" }]);
  expect(shown).toBe(second);
  await answer("2", [{ type: "tv", year: 1998 }]);
  await act(() => vi.waitFor(() => expect(shown).toEqual({ ...second, type: "tv", year: 1998 })));
  await render(first);
  expect(shown).toEqual({ ...first, type: "movie" });
  expect(first).toEqual({ id: "1", sourceId: "apk:1", year: 2020 });
  await act(async () => root.unmount());
});
