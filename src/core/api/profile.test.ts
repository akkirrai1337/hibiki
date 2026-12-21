import { expect, it } from "vitest";
import type { Platform } from "../../platform/types";
import { installPlatform } from "../platform";
import { createProfileApi } from "./profile";

it("keeps the banner there was when a new one cannot be written, and drops it once one is", async () => {
  const files = new Set(["p/banner-1.png", "p/avatar.png"]);
  let full = true;
  installPlatform({
    paths: { profile: "p" },
    files: {
      join: (...parts: string[]) => parts.join("/"), mkdir: async () => undefined,
      list: async () => [...files].map((path) => path.slice(2)),
      remove: async (path: string) => void files.delete(path),
      writeBytes: async (path: string) => {
        files.add(path);
        if (full) throw new Error("ENOSPC");
      },
    },
  } as unknown as Platform);
  const profile = createProfileApi();
  await expect(profile.setBanner(new ArrayBuffer(1), "image/png")).rejects.toThrow("ENOSPC");
  expect([...files]).toEqual(["p/banner-1.png", "p/avatar.png"]);
  full = false;
  const name = await profile.setBanner(new ArrayBuffer(1), "image/png");
  expect([...files]).toEqual(["p/avatar.png", `p/${name}`]);
});
