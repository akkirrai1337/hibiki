import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../logger", () => ({ logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

import type { PlayerLink } from "@shared/types";
import type { Platform } from "../../platform/types";
import { ExtensionRuntime } from "../extensions/runtime";
import { installPlatform } from "../platform";
import { asLinksOf, qualityIn } from "./resolve";
import { runBuiltIn } from "./run";
import { enabledByDefault, updateBuiltInState } from "./state";
import { yummy } from "./yummy";
import { groupsOf, linksOf, type YummyVideo } from "./yummy/playback";

const PACKAGE = yummy.videoPackage;
const video = (player: string, dub: string, number = "1", iframe_url = `//host.test/${player}/${number}`): YummyVideo => ({
  video_id: 7, number, iframe_url, data: { player: `Плеер ${player}`, dubbing: `Озвучка ${dub}` }, skips: { opening: { time: 10, length: 90 }, ending: null },
});

describe("YummyAnime's players", () => {
  it("offers only the dubs and episodes the extension can open", () => {
    const groups = groupsOf([video("Alloha", "A"), video("Kodik", "B", "10"), video("Kodik", "B", "2"), video("Alloha", "B", "3")]);
    expect(groups.map((group) => [group.id, group.episodes.map((episode) => episode.id)])).toEqual([["B", ["2", "10"]]]);
  });

  it("puts the players in order and names them as the extension does", () => {
    const links = linksOf([
      video("CVH", "B"), video("VK", "B", "1", "//ru.yummyani.me/iframeVK.html?id=-5_6"), video("Kodik", "B"), video("Alloha", "B"), video("Kodik", "C"), video("Kodik", "B", "2"),
    ], "15", "B", "1");
    expect(links.map((link) => link.playerName)).toEqual(["Kodik", "VK", "CVH"]);
    expect(links[0]).toMatchObject({ type: "EMBED", url: "https://host.test/Kodik/1", translation: "B", videoId: "7", segments: [{ type: "OPENING", startMs: 10_000, endMs: 100_000 }] });
    expect(links[0].resolver).toMatchObject({ hosterName: "Озвучка B (Kodik)", episodeId: null });
    // VK's page on the site goes over as VK's own; CVH is looked up in the episode's list.
    expect(links[1].url).toBe("https://vk.com/video_ext.php?id=-5_6");
    expect(links[2].resolver).toMatchObject({ hosterName: "Озвучка B (CVH)", episodeId: "15|1" });
  });

  it("makes the extension's streams this episode's", () => {
    const [link] = linksOf([video("Kodik", "B")], "15", "B", "1");
    const stream = (quality: string, type: PlayerLink["type"] = "DIRECT_HLS"): PlayerLink => ({ url: `https://cdn/${quality}`, type, quality, playerName: "Озвучка B (Kodik)" });
    const links = asLinksOf(link, [stream("Озвучка B (480p Kodik)"), stream("Озвучка B (1080p Kodik)"), stream("page", "EMBED")]);
    expect(links.map((item) => item.quality)).toEqual(["1080p", "480p"]);
    expect(links[0]).toMatchObject({ playerName: "Kodik", translation: "B", videoId: "7" });
    expect(links[0].resolver).toBeUndefined();
    expect(qualityIn("AniLibria (VK) ")).toBeNull();
  });
});

describe("YummyAnime's search", () => {
  it("leaves out the excluded genres by the name the API knows", async () => {
    const asked: string[] = [];
    const bridge = async (_method: string, { url }: { url: string }) => { asked.push(url); return { ok: true, status: 200, body: JSON.stringify({ response: [] }) }; };
    await runBuiltIn(yummy, "search", [{ filters: { genres: { include: ["drama"], exclude: ["komediya"] } } }], {}, bridge as never, { timeoutMs: 1000 });
    const params = new URL(asked[0]).searchParams;
    expect([params.get("genres"), params.get("exclude_genres")]).toEqual(["drama", "komediya"]);
  });
});

describe("YummyAnime's filters and account", () => {
  /** Answers each request by its path, remembering what was asked. */
  function site(answers: Record<string, unknown> = {}) {
    const asked: Array<{ method: string; path: string; params: URLSearchParams; body?: string }> = [];
    const bridge = async (_method: string, { url, options }: { url: string; options?: { method?: string; body?: string } }) => {
      const { pathname, searchParams } = new URL(url);
      asked.push({ method: options?.method ?? "GET", path: pathname, params: searchParams, body: options?.body });
      return { ok: true, status: 200, body: JSON.stringify({ response: answers[pathname] ?? [] }) };
    };
    return { asked, bridge: bridge as never };
  }
  const signedIn = { session_token: "t", session_token_at: String(Date.now()) };
  const run = async (method: Parameters<typeof runBuiltIn>[1], args: unknown[], { bridge }: ReturnType<typeof site>, storage: Record<string, string> = signedIn) => {
    const result = await runBuiltIn(yummy, method, args, storage, bridge, { timeoutMs: 1000 });
    if (!result.ok) throw new Error(result.error);
    return result.result as never;
  };

  it("asks for the best first, and leaves out the account's lists only when there is an account", async () => {
    const request = { sort: "rating", filters: { hideListed: ["completed"] } };
    const out = site();
    await run("search", [request], out, {});
    expect(out.asked[0].params.get("sort_forward")).toBe("false");
    expect(out.asked[0].params.get("exclude_list")).toBeNull();
    const signed = site();
    await run("search", [request], signed);
    expect(signed.asked[0].params.get("exclude_list")).toBeTruthy();
  });

  it("reads replies from the first one, and edits with a PATCH", async () => {
    const thread = site({ "/comments/9/children": { comments: [{ id: 3, user_id: 5 }, { id: 2, deleted_at: 1 }, { id: 1 }] } });
    expect(await run("listComments", [{ animeId: "1", parentId: "9" }], thread)).toMatchObject([{ id: "1", authorId: null }, { id: "3", authorId: "5" }]);
    await run("editComment", [{ commentId: "3", text: "x" }], thread);
    expect(thread.asked[1]).toMatchObject({ method: "PATCH", path: "/comments/3", body: JSON.stringify({ text: "x" }) });
  });

  it("makes plain notices of the site's, with the title each is about", async () => {
    const page = site({ "/profile/notifications": [
      { id: 1, date: 10, title_html: "<b>Наруто</b>", text_html: "<p>Вышла&nbsp;5 серия</p>\n<p>&laquo;B&raquo; &#33;</p>", click_uri: "/catalog/item/naruto", type: "anime_episode", viewed: false },
      { id: 2, date: 9, title_html: "Ответ", click_uri: "/blog/1", type: "comment", viewed: true },
      { id: 3, date: 8, type: "friend" },
    ] });
    expect(await run("listNotifications", [], page)).toMatchObject([
      { id: "1", kind: "episode", title: "Наруто", text: "Вышла 5 серия\n«B» !", createdAt: 10_000, read: false, animeId: "naruto", url: "https://ru.yummyani.me/catalog/item/naruto" },
      { id: "2", kind: "comment", read: true, animeId: null },
    ]);
  });

  it("renews a token a few days old", async () => {
    const page = site({ "/profile/token": { token: "fresh" } });
    const result = await runBuiltIn(yummy, "listNotifications", [], { session_token: "t" }, page.bridge, { timeoutMs: 1000 });
    expect(result).toMatchObject({ ok: true, storageWrites: { session_token: "fresh" } });
  });

  it("follows the dub on the player that is furthest, and unfollows each once", async () => {
    const videos = [{ ...video("Kodik", "B", "3"), video_id: 1 }, { ...video("CVH", "B", "4"), video_id: 2 }, { ...video("Kodik", "B", "4"), video_id: 3 }];
    const free = site({ "/anime/15/videos": videos });
    expect(await run("setSubscription", [{ animeId: "15", groupId: "B" }], free)).toEqual({ groupIds: ["B"] });
    expect(free.asked[1]).toMatchObject({ method: "PUT", path: "/video/3/subscribe" });
    const followed = site({ "/anime/15/videos": videos.map((item) => ({ ...item, subscribed: item.data.player!.includes("Kodik") })) });
    expect(await run("setSubscription", [{ animeId: "15", groupId: null }], followed)).toEqual({ groupIds: [] });
    expect(followed.asked.filter((request) => request.method === "DELETE")).toHaveLength(1);
  });
});

describe("a call of a built-in source", () => {
  const bridge = (answer: { status: number; body: unknown }) => vi.fn(async () => ({ ok: answer.status < 400, status: answer.status, body: JSON.stringify(answer.body) }));
  const call = (method: "loginWeb" | "postComment", args: unknown[], answer: ReturnType<typeof bridge>) =>
    runBuiltIn(yummy, method, args, {}, answer as never, { timeoutMs: 1000 });

  it("keeps the session the sign-in window brought back", async () => {
    const result = await call("loginWeb", [[{ name: "yummy_token", value: "t" }]], bridge({ status: 200, body: { response: { id: 5, nickname: "me" } } }));
    expect(result).toMatchObject({ ok: true, result: { id: "5", name: "me" }, storageWrites: { session_token: "t" } });
  });

  it("drops a session that cannot read its own profile", async () => {
    const result = await call("loginWeb", [[{ name: "yummy_token", value: "t" }]], bridge({ status: 403, body: { error: "Нет доступа" } }));
    expect(result).toMatchObject({ ok: false, error: "Нет доступа", storageWrites: { session_token: null } });
  });

  it("refuses to write as nobody, without asking the site", async () => {
    const asked = bridge({ status: 200, body: {} });
    expect((await call("postComment", [{ animeId: "1", text: "hi" }], asked)).ok).toBe(false);
    expect(asked).not.toHaveBeenCalled();
  });

  it("gives up when its time is out or it is cancelled", async () => {
    const never = (() => new Promise(() => undefined)) as never;
    await expect(runBuiltIn(yummy, "getSettings", [], {}, never, { timeoutMs: 5 })).rejects.toMatchObject({ name: "TimeoutError" });
    const controller = new AbortController();
    const running = runBuiltIn(yummy, "getSettings", [], {}, never, { timeoutMs: 1000, signal: controller.signal });
    controller.abort();
    await expect(running).rejects.toMatchObject({ name: "AbortError" });
  });
});

describe("the built-in source among the installed ones", () => {
  let files: Map<string, string>;
  let packages: string[];
  const uninstall = vi.fn(async (name: string) => { packages = packages.filter((item) => item !== name); });

  function start(systemLanguage: string) {
    installPlatform({
      systemLanguage,
      app: { version: () => "9.9.9" },
      paths: { userData: "data", extensionStorage: "store" },
      events: { emit: vi.fn() },
      files: {
        join: (...parts: string[]) => parts.join("/"),
        exists: async (path: string) => files.has(path),
        list: async (dir: string) => [...files.keys()].filter((path) => path.startsWith(`${dir}/`) && !path.slice(dir.length + 1).includes("/")).map((path) => path.slice(dir.length + 1)),
        readText: async (path: string) => files.get(path)!,
        writeText: async (path: string, text: string) => { files.set(path, text); },
        remove: async (path: string) => { files.delete(path); },
      },
      apkSources: { list: async () => packages.map((packageName) => ({ id: `apk:${packageName}`, name: packageName, version: "1", packageName, settings: [], capabilities: [], isNsfw: false })), uninstall },
    } as unknown as Platform);
    return new ExtensionRuntime("ext");
  }
  const ids = (runtime: ExtensionRuntime) => runtime.list().map((source) => source.id);

  beforeEach(() => { files = new Map(); packages = []; uninstall.mockClear(); });

  it("is on from the start where the system is in Russian, and only there", async () => {
    expect(enabledByDefault("ru", "ru-RU", false)).toBe(true);
    expect(enabledByDefault("ru", "uk-UA", false)).toBe(false);
    expect(enabledByDefault("ru", "en-US", true)).toBe(true);
    const runtime = start("ru-RU");
    await runtime.reload();
    expect(ids(runtime)).toEqual(["yummy-anime"]);
    // The system's language changing afterwards does not take it away.
    const later = start("en-US");
    await later.reload();
    expect(ids(later)).toEqual(["yummy-anime"]);
  });

  it("takes the place of the one installed from a repository, whose files go", async () => {
    files.set("ext/yummy-anime.manifest.json", JSON.stringify({ id: "yummy-anime", name: "Old", version: "1.3.20" }));
    files.set("ext/yummy-anime.js", "var Provider = {};");
    files.set("ext/yummy-anime.origin", "https://repo");
    const runtime = start("en-US");
    await runtime.reload();
    expect(runtime.list()).toMatchObject([{ id: "yummy-anime", builtIn: true, version: "9.9.9" }]);
    expect(runtime.installedVersions().size).toBe(0);
    expect([...files.keys()].filter((path) => path.startsWith("ext/"))).toEqual([]);
  });

  it("removes what the JS sources left: scripts, player resolvers and stored values, but not the built-in source's", async () => {
    for (const path of ["ext/animego.manifest.json", "ext/animego.js", "ext/animego.origin", "ext/resolvers/kodik.manifest.json", "ext/resolvers/kodik.js"]) files.set(path, "{}");
    files.set("store/animego.json", "{\"session\":\"t\"}");
    files.set("store/yummy-anime.json", "{\"session_token\":\"t\"}");
    const runtime = start("ru-RU");
    await runtime.reload();
    expect(ids(runtime)).toEqual(["yummy-anime"]);
    expect([...files.keys()].sort()).toEqual(expect.arrayContaining(["store/yummy-anime.json"]));
    expect([...files.keys()].filter((path) => path.startsWith("ext/") || path === "store/animego.json")).toEqual([]);
  });

  it("hides the video extension the app installed, and removes it when switched off", async () => {
    packages = [PACKAGE, "other"];
    const runtime = start("ru-RU");
    await updateBuiltInState("yummy-anime", { ownsVideo: true });
    await runtime.reload();
    expect(ids(runtime)).toEqual(["yummy-anime", "apk:other"]);
    await runtime.setBuiltInEnabled("yummy-anime", false);
    expect(uninstall).toHaveBeenCalledWith(PACKAGE);
    expect(ids(runtime)).toEqual(["apk:other"]);
  });

  it("leaves a video extension the person installed alone", async () => {
    packages = [PACKAGE];
    const runtime = start("ru-RU");
    await runtime.reload();
    expect(ids(runtime)).toEqual(["yummy-anime", `apk:${PACKAGE}`]);
    await runtime.setBuiltInEnabled("yummy-anime", false);
    expect(uninstall).not.toHaveBeenCalled();
  });
});
