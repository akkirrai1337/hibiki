import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Platform } from "../../platform/types";
import { installPlatform } from "../platform";
import { TrackerSignedOutError, completeSignIn, withToken } from "./oauth";
import { TrackerAuthError, type TrackerProvider } from "./provider";
import { loadSession, newSessionEpoch, saveSession, updateSession } from "./session";

vi.mock("../logger", () => ({ logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

const files = new Map<string, string>();
const emitted: unknown[] = [];

installPlatform({
  paths: { userData: "data" },
  files: {
    join: (...parts: string[]) => parts.join("/"),
    exists: async (path: string) => files.has(path),
    readText: async (path: string) => files.get(path) ?? "",
    writeText: async (path: string, text: string) => void files.set(path, text),
    mkdir: async () => undefined,
    remove: async (path: string) => void files.delete(path),
  },
  secureStore: { isAvailable: async () => false },
  events: { emit: (_channel: string, payload: unknown) => void emitted.push(payload) },
} as unknown as Platform);

function provider(overrides: Partial<TrackerProvider> = {}): TrackerProvider {
  return {
    id: "mal",
    name: "MyAnimeList",
    idsAreMal: true,
    redirectUri: "hibiki://mal-auth",
    configured: () => true,
    authorizeUrl: () => "https://example.test/authorize",
    parseRedirect: () => null,
    exchangeCode: vi.fn(),
    refreshTokens: vi.fn(async () => ({ accessToken: "fresh", refreshToken: "refresh-2", expiresAt: Date.now() + 3_600_000 })),
    viewer: vi.fn(async () => ({ id: 7, name: "someone", avatarUrl: null })),
    media: vi.fn(),
    search: vi.fn(),
    entry: vi.fn(),
    save: vi.fn(),
    library: vi.fn(),
    ...overrides,
  };
}

const signedIn = (expiresAt: number) => ({ accessToken: "old", refreshToken: "refresh-1", expiresAt, user: { id: 7, name: "someone", avatarUrl: null } });

beforeEach(async () => {
  files.clear();
  emitted.length = 0;
  await saveSession("mal", {});
});

describe("withToken", () => {
  it("does not retry under a sign-in made while the request ran", async () => {
    await saveSession("mal", signedIn(Date.now() + 3_600_000));
    const mal = provider();
    const work = vi.fn(async () => {
      newSessionEpoch("mal");
      throw new TrackerAuthError("refused");
    });
    await expect(withToken("mal", mal, work)).rejects.toBeInstanceOf(TrackerSignedOutError);
    expect(work).toHaveBeenCalledTimes(1);
    expect(mal.refreshTokens).not.toHaveBeenCalled();
    expect((await loadSession("mal")).needsSignIn).toBeFalsy();
  });

  it("keeps both of two session changes made at once", async () => {
    await saveSession("mal", signedIn(Date.now() + 3_600_000));
    await Promise.all([updateSession("mal", { refreshToken: "refresh-2" }), updateSession("mal", { syncOff: true })]);
    const session = await loadSession("mal");
    expect(session.refreshToken).toBe("refresh-2");
    expect(session.syncOff).toBe(true);
  });

  it("uses the stored token while it is good", async () => {
    await saveSession("mal", signedIn(Date.now() + 3_600_000));
    const mal = provider();
    expect(await withToken("mal", mal, async (token, viewerId) => `${token}:${viewerId}`)).toBe("old:7");
    expect(mal.refreshTokens).not.toHaveBeenCalled();
  });

  it("refreshes a token about to run out, once for callers that ask together", async () => {
    await saveSession("mal", signedIn(Date.now() + 1_000));
    const mal = provider();
    const tokens = await Promise.all([withToken("mal", mal, async (token) => token), withToken("mal", mal, async (token) => token)]);
    expect(tokens).toEqual(["fresh", "fresh"]);
    expect(mal.refreshTokens).toHaveBeenCalledTimes(1);
    expect((await loadSession("mal")).refreshToken).toBe("refresh-2");
  });

  it("keeps the account when a refresh fails for the network", async () => {
    await saveSession("mal", signedIn(Date.now() - 1));
    const mal = provider({ refreshTokens: vi.fn(async () => { throw new Error("socket hang up"); }) });
    await expect(withToken("mal", mal, async (token) => token)).rejects.toThrow("socket hang up");
    const session = await loadSession("mal");
    expect(session.needsSignIn).toBeFalsy();
    expect(session.refreshToken).toBe("refresh-1");
  });

  it("asks to sign in again when the refresh token is refused", async () => {
    await saveSession("mal", signedIn(Date.now() - 1));
    const mal = provider({ refreshTokens: vi.fn(async () => { throw new TrackerAuthError("invalid_grant"); }) });
    await expect(withToken("mal", mal, async (token) => token)).rejects.toBeInstanceOf(TrackerSignedOutError);
    expect((await loadSession("mal")).needsSignIn).toBe(true);
    expect(emitted).toContain("mal");
  });

  it("refreshes and retries once when a request is refused before the stated expiry", async () => {
    await saveSession("mal", signedIn(Date.now() + 3_600_000));
    const mal = provider();
    const work = vi.fn(async (token: string) => {
      if (token === "old") throw new TrackerAuthError("401");
      return token;
    });
    expect(await withToken("mal", mal, work)).toBe("fresh");
    expect(work).toHaveBeenCalledTimes(2);
  });

  it("is signed out without a session", async () => {
    await expect(withToken("mal", provider(), async () => "never")).rejects.toBeInstanceOf(TrackerSignedOutError);
  });
});

describe("completeSignIn", () => {
  const redirecting = (state: string | null) =>
    provider({
      parseRedirect: () => ({ kind: "code", code: "the-code", state }),
      exchangeCode: vi.fn(async () => ({ accessToken: "new", refreshToken: "r", expiresAt: null })),
    });

  it("signs in when the state matches the sign-in started here", async () => {
    await saveSession("mal", { pendingSince: Date.now(), pendingState: "abc", pendingVerifier: "v" });
    const mal = redirecting("abc");
    await completeSignIn("mal", mal, "hibiki://mal-auth?code=the-code&state=abc");
    expect(mal.exchangeCode).toHaveBeenCalledWith("the-code", "v");
    const session = await loadSession("mal");
    expect(session.accessToken).toBe("new");
    expect(session.pendingState).toBeNull();
  });

  it("ignores an answer with another state, or none, and keeps waiting for its own", async () => {
    for (const state of ["xyz", null]) {
      await saveSession("mal", { pendingSince: Date.now(), pendingState: "abc", pendingVerifier: "v" });
      const mal = redirecting(state);
      await completeSignIn("mal", mal, "hibiki://mal-auth?code=the-code");
      expect(mal.exchangeCode).not.toHaveBeenCalled();
      const session = await loadSession("mal");
      expect(session.pendingState).toBe("abc");
      expect(session.signInError).toBeUndefined();
    }
  });

  it("lets an error end only the sign-in it belongs to", async () => {
    await saveSession("mal", { pendingSince: Date.now(), pendingState: "abc", pendingVerifier: "v" });
    await completeSignIn("mal", provider({ parseRedirect: () => ({ kind: "error", error: "access_denied", state: "old" }) }), "hibiki://mal-auth?error=x");
    expect((await loadSession("mal")).pendingState).toBe("abc");
    await completeSignIn("mal", provider({ parseRedirect: () => ({ kind: "error", error: "access_denied", state: "abc" }) }), "hibiki://mal-auth?error=x");
    const session = await loadSession("mal");
    expect(session.pendingState).toBeNull();
    expect(session.signInError).toBe("access_denied");
  });

  it("exchanges a code once when the link is handed over twice at once", async () => {
    await saveSession("mal", { pendingSince: Date.now(), pendingState: "abc", pendingVerifier: "v" });
    const mal = redirecting("abc");
    await Promise.all([
      completeSignIn("mal", mal, "hibiki://mal-auth?code=the-code&state=abc"),
      completeSignIn("mal", mal, "hibiki://mal-auth?code=the-code&state=abc"),
    ]);
    expect(mal.exchangeCode).toHaveBeenCalledTimes(1);
    const session = await loadSession("mal");
    expect(session.accessToken).toBe("new");
    expect(session.signInError ?? null).toBeNull();
  });

  it("refuses a redirect no sign-in here was waiting for", async () => {
    const mal = redirecting("abc");
    await completeSignIn("mal", mal, "hibiki://mal-auth?code=the-code&state=abc");
    expect(mal.exchangeCode).not.toHaveBeenCalled();
    expect((await loadSession("mal")).signInError).toMatch(/no sign-in/);
  });
});

describe("a redirect handed over again", () => {
  it("leaves a signed-in account alone", async () => {
    await saveSession("mal", { accessToken: "old", refreshToken: "r", expiresAt: Date.now() + 3_600_000, user: { id: 7, name: "someone", avatarUrl: null } });
    const mal = provider({ parseRedirect: () => ({ kind: "code", code: "c", state: "s" }) });
    await completeSignIn("mal", mal, "hibiki://mal-auth?code=c&state=s");
    const session = await loadSession("mal");
    expect(session.signInError ?? null).toBeNull();
    expect(session.accessToken).toBe("old");
  });
});
