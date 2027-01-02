import { expect, it } from "vitest";
import type { SourceContext } from "../types";
import { listLibrary, syncLibraryEntry } from "./account";

function account(status: number, payload: unknown): SourceContext {
  return {
    storage: { get: () => "test", set: () => {}, remove: () => {} },
    fetch: async url => url.endsWith("/profile")
      ? { status: 200, ok: true, headers: {}, body: JSON.stringify({ response: { id: 42 } }) }
      : { status, ok: status === 200, headers: {}, body: JSON.stringify(payload) },
  };
}

it("accepts a genuine empty library", async () => {
  expect(await listLibrary(account(200, { response: [] }))).toEqual([]);
});

it("rejects a list error envelope instead of returning an empty library", async () => {
  await expect(listLibrary(account(200, { error: "temporarily unavailable" }))).rejects.toThrow();
});

it("does not report successful removal when the site returns HTTP 503", async () => {
  await expect(syncLibraryEntry(account(503, { error: "offline" }), { animeId: "a", category: null })).rejects.toThrow();
});
