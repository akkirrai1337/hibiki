import { expect, it, vi } from "vitest";
import { on, openDevice } from "../sync/syncDevices.testkit";
import { createLibraryApi, type LibrarySyncRuntime } from "./library";

vi.mock("../sync/client", () => ({ requestSync: vi.fn() }));
vi.mock("../tracking/hooks", () => ({ onLibraryChanged: vi.fn() }));
vi.mock("../logger", () => ({ logger: { info: vi.fn(), warn: vi.fn() } }));

async function setup(enabled: boolean, syncLibraryEntry: LibrarySyncRuntime["syncLibraryEntry"]) {
  on(await openDevice());
  return createLibraryApi({
    list: () => [{ id: "s", name: "Test", version: "1", isNsfw: false, settings: [], capabilities: ["LIBRARY_SYNC"] }],
    getAccount: async () => ({ id: "1", name: "Test" }),
    isLibrarySyncEnabled: async () => enabled,
    listLibrary: async () => [{ animeId: "a", category: "completed" }],
    syncLibraryEntry,
  });
}

const title = { animeId: "a", sourceId: "s", addedAt: 1, anime: { id: "a", sourceId: "s" } };

it("keeps the account category when rating a local favourite with list sync off", async () => {
  const send = vi.fn<LibrarySyncRuntime["syncLibraryEntry"]>().mockResolvedValue(undefined);
  const { library, ratings } = await setup(false, send);
  await library.upsert({ ...title, category: "favorite" });
  await ratings.set("s", "a", 9);
  expect(send).toHaveBeenCalledExactlyOnceWith("s", { animeId: "a", category: "completed", rating: 9 });
});

it("does not restore a removed favourite when an earlier account write is slow", async () => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const applied: (string | null)[] = [];
  const { library } = await setup(true, async (_, { category }) => {
    if (category === "favorite") await gate;
    applied.push(category);
  });
  await library.upsert({ ...title, category: "favorite" });
  await library.remove("s", "a");
  release();
  await vi.waitFor(() => expect(applied).toHaveLength(2));
  expect(await library.list()).toEqual([]);
  expect(applied.at(-1)).toBeNull();
});
