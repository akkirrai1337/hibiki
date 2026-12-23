// @vitest-environment jsdom
// Phone: no hover and narrow cards, so the line under the title says everything, without badges, and a
// card for browsing (catalog, search) shows its genres and carries the rating on the poster.
import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("@/lib/mobile", () => ({ isMobile: true }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

afterEach(cleanup);

it("keeps the year and the rating in one line of text", async () => {
  const { PosterCard } = await import("./AnimeCard");
  const view = render(<PosterCard title="Sample" year={2024} rating={8.5} />);
  expect(view.getByText("2024 · ★ 8.50")).toBeTruthy();
});

it("shows the genres and the rating on a card for browsing", async () => {
  const { PosterCard } = await import("./AnimeCard");
  const view = render(<PosterCard title="Sample" year={2024} rating={8.5} genres={["Action", "Drama", "Comedy"]} detailed />);
  expect(view.getByText("2024")).toBeTruthy();
  expect(view.getByText("8.50")).toBeTruthy();
  expect(view.getByText("Action, Drama")).toBeTruthy();
});
