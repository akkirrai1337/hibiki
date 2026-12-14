import { describe, expect, it, vi } from "vitest";

vi.mock("../logger", () => ({ logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

import type { Platform } from "../../platform/types";
import { installPlatform } from "../platform";
import { ExtensionRuntime } from "./runtime";
import { cloudflareCheckOf, siteCheckOf } from "@shared/cloudflare";

type Internals = { apkSources: Array<{ id: string; version: string }>; runApk: (method: string, sourceId: string, args: unknown[]) => Promise<unknown> };

/** A runtime whose one APK source fails with `message`, as the native side words it. */
async function failure(message: string): Promise<unknown> {
  installPlatform({ apkSources: { call: async () => { throw new Error(message); } } } as unknown as Platform);
  const runtime = new ExtensionRuntime("unused") as unknown as Internals;
  runtime.apkSources = [{ id: "apk:rezka", version: "1" }];
  return runtime.runApk("getPlayerLinks", "apk:rezka", []).then(() => null, (error: unknown) => error);
}

// What apk-host sends for the case that started this: the extension blames a missing sign-in, but the
// last page its requests got was Anubis's wall.
const REZKA_WORDS = "Страница просмотра не открылась — возможно, требуется вход.";
const page = (json: object) => ` [hibiki-page:${JSON.stringify(json)}]`;

describe("a source call that fails after its site answered with a page", () => {
  it("carries that page, whatever the source blames, and no marker text of the native side", async () => {
    const error = await failure(REZKA_WORDS + page({ url: "https://hdrezka.me/films/1.html", status: 200, title: "Проверяем, что вы не бот!" }));
    const site = siteCheckOf(error);
    expect(site).toMatchObject({ url: "https://hdrezka.me/films/1.html", host: "hdrezka.me", status: 200, title: "Проверяем, что вы не бот!", message: REZKA_WORDS });
    expect((error as Error).message).not.toContain("hibiki-page");
    expect(cloudflareCheckOf(error)).toBeNull();
  });

  it("opens the site's front page when the answer was no document (an ajax refusal has nothing to show)", async () => {
    const site = siteCheckOf(await failure("boom" + page({ url: "https://rezka.test/ajax/get_cdn_series/?t=1", status: 403, title: null })));
    expect(site).toMatchObject({ url: "https://rezka.test/", status: 403, title: null });
  });

  it("leaves a failure with no page alone, and a known check as that check", async () => {
    expect(siteCheckOf(await failure("no network"))).toBeNull();
    const challenge = await failure("Anubis challenge could not be solved for https://hdrezka.me/films/1.html");
    expect(cloudflareCheckOf(challenge)?.host).toBe("hdrezka.me");
    expect(siteCheckOf(challenge)).toBeNull();
  });

  it("ignores a page marker that is not valid", async () => {
    expect(siteCheckOf(await failure("boom [hibiki-page:{not json}]"))).toBeNull();
  });
});
