// @vitest-environment jsdom
// Desktop: a card's hover overlay carries genres and the full description, the same on every page
// (the library, the catalog and search used to draw two different cards).
import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("@/lib/mobile", () => ({ isMobile: false }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

afterEach(cleanup);

it("shows genres and the description on a card's hover", async () => {
  const { PosterCard } = await import("./AnimeCard");
  const view = render(<PosterCard title="Sample" genres={["Action", "Drama"]} description="Preview" meta="TV" />);
  expect(view.getByText("Action")).toBeTruthy();
  expect(view.getByText("Drama")).toBeTruthy();
  expect(view.getByText("Preview")).toBeTruthy();
});

it("shows the rating as a pill of its own, next to the type", async () => {
  const { PosterCard } = await import("./AnimeCard");
  const view = render(<PosterCard title="Sample" type="ONA" rating={8.5} year={2024} />);
  expect(view.getByText("ONA")).toBeTruthy();
  expect(view.getByText("2024")).toBeTruthy();
  // formatRating keeps two decimals for a fractional score.
  expect(view.getByText("8.50")).toBeTruthy();
  // The rating is no longer buried in the year/episodes line.
  expect(view.queryByText(/★/)).toBeNull();
});

it("never repeats the title in the hover overlay", async () => {
  const { PosterCard } = await import("./AnimeCard");
  const view = render(<PosterCard title="Sample" />);
  // Once under the poster, once for the whole card - not a second time over the picture.
  expect(view.getAllByText("Sample")).toHaveLength(1);
});

it("never repeats the meta line in the hover overlay", async () => {
  const { PosterCard } = await import("./AnimeCard");
  // The tracker's "3/26 ep." sits under the poster; hovering must not show it a second time.
  const view = render(<PosterCard title="Sample" meta="3/26 ep." />);
  expect(view.getAllByText("3/26 ep.")).toHaveLength(1);
});

it("shows the genres even when the source gave no description", async () => {
  const { PosterCard } = await import("./AnimeCard");
  const view = render(<PosterCard title="Sample" genres={["Action", "Drama"]} meta="TV" />);
  expect(view.getByText("Action")).toBeTruthy();
  expect(view.getByText("Drama")).toBeTruthy();
});
