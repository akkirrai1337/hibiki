import { describe, expect, it } from "vitest";
import { myAnimeListProvider } from "./providers/myanimelist";
import { shikimoriProvider } from "./providers/shikimori";

// Pure redirect parsing: what the browser hands back after a sign-in. The token exchange itself
// needs a network and a real client id, so it is not covered here.
describe("sign-in redirects", () => {
  it("reads Shikimori's code and state", () => {
    expect(shikimoriProvider.parseRedirect("hibiki://shikimori-auth?code=abc&state=xyz")).toEqual({ kind: "code", code: "abc", state: "xyz" });
  });

  it("reads MAL's code and state, with or without a trailing slash", () => {
    const expected = { kind: "code", code: "abc", state: "xyz" };
    expect(myAnimeListProvider.parseRedirect("hibiki://mal-auth/?code=abc&state=xyz")).toEqual(expected);
    expect(myAnimeListProvider.parseRedirect("hibiki://mal-auth?code=abc&state=xyz")).toEqual(expected);
  });

  it("reports a denied sign-in", () => {
    expect(shikimoriProvider.parseRedirect("hibiki://shikimori-auth?error=access_denied")).toEqual({ kind: "error", error: "access_denied" });
  });

  it("ignores links that belong to another tracker", () => {
    expect(shikimoriProvider.parseRedirect("hibiki://mal-auth?code=abc")).toBeNull();
    expect(myAnimeListProvider.parseRedirect("hibiki://anilist-auth#access_token=abc")).toBeNull();
    expect(myAnimeListProvider.parseRedirect("hibiki://watch/a/b/c/d")).toBeNull();
  });
});
