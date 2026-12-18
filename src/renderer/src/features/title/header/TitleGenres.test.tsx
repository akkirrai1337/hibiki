// @vitest-environment jsdom
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { TitleGenres } from "./TitleStory";

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("@/components/GenreChip", () => ({ GenreChip: ({ genre }: { genre: string }) => <span>{genre}</span> }));
afterEach(cleanup);

const genres = (count: number) => Array.from({ length: count }, (_, i) => `genre ${i + 1}`);

it("unfolds the rest of the genres and folds them back", () => {
  const view = render(<TitleGenres genres={genres(12)} sourceId="s" />);
  expect(view.queryByText("genre 7")).toBeNull();
  fireEvent.click(view.getByText("+6"));
  expect(view.getByText("genre 12")).toBeTruthy();
  fireEvent.click(view.getByText("detail.relatedShowLess"));
  expect(view.queryByText("genre 7")).toBeNull();
  expect(view.getByText("+6")).toBeTruthy();
});

it("has nothing to fold when all of them fit", () => {
  const view = render(<TitleGenres genres={genres(7)} sourceId="s" />);
  expect(view.getByText("genre 7")).toBeTruthy();
  expect(view.queryByRole("button")).toBeNull();
});
