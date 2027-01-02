// @vitest-environment jsdom
import { afterEach, expect, it } from "vitest";
import { episodeFavoriteKey, useEpisodeFavoritesStore } from "./episodeFavoritesStore";

afterEach(() => {
  useEpisodeFavoritesStore.setState({ favorites: {} });
  useEpisodeFavoritesStore.persist.clearStorage();
});

it("keeps the same episode number independent across titles after rehydration", async () => {
  const first = episodeFavoriteKey("src", "show1", "1");
  const second = episodeFavoriteKey("src", "show2", "1");
  useEpisodeFavoritesStore.getState().toggleFavorite(first);
  await useEpisodeFavoritesStore.persist.rehydrate();
  expect(useEpisodeFavoritesStore.getState().favorites).toEqual({ [first]: true });
  expect(useEpisodeFavoritesStore.getState().favorites[second]).toBeUndefined();
});

it("keeps favourite marks separate when source identifiers contain colons", () => {
  const first = episodeFavoriteKey("src", "show:2", "1");
  const second = episodeFavoriteKey("src", "show", "2:1");
  useEpisodeFavoritesStore.getState().toggleFavorite(first);
  expect(useEpisodeFavoritesStore.getState().favorites[second]).toBeUndefined();
});
