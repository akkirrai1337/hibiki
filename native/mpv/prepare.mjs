// What mpv on Windows needs beside the app, put into native/mpv/bin: the module that shows its pictures
// (hibiki_mpv.cc, built here - Visual Studio's C++ tools are needed) and libmpv itself, downloaded and
// checked against the hashes below. `node native/mpv/prepare.mjs`, before `npm run dev` or a build;
// without it the app plays everything in its own player.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ARCHIVE = process.env.HIBIKI_LIBMPV_URL
  || "https://github.com/zhongfly/mpv-winbuild/releases/download/2026-12-23-af4a2cd749/mpv-dev-x86_64-20261223-git-af4a2cd749.7z";
const ARCHIVE_SHA256 = "b82c71041d0bf6753de13cf507bd8a36fd8098325edf737cd2d0e56b171c5eb7";
const LIBRARY_SHA256 = "5bb78b21e477a8712dfb91aef40fef8b3ec5ff66d67b9a2364abd488066f49de";

if (process.platform !== "win32") {
  console.log("mpv is for Windows only here; nothing to do.");
  process.exit(0);
}
const here = path.dirname(fileURLToPath(import.meta.url));
const bin = path.join(here, "bin");
mkdirSync(bin, { recursive: true });

const require = createRequire(import.meta.url);
const electron = JSON.parse(readFileSync(path.join(here, "../../node_modules/electron/package.json"), "utf8")).version;
execFileSync(process.execPath, [
  require.resolve("node-gyp/bin/node-gyp.js"), "rebuild", `--target=${electron}`, "--arch=x64",
  "--dist-url=https://electronjs.org/headers", `--devdir=${path.join(os.homedir(), ".electron-gyp")}`,
], { cwd: here, stdio: "inherit" });
copyFileSync(path.join(here, "build/Release/hibiki_mpv.node"), path.join(bin, "hibiki_mpv.node"));
copyFileSync(path.join(here, "NOTICE.txt"), path.join(bin, "NOTICE.txt"));

const sha256 = (data) => createHash("sha256").update(data).digest("hex");
const library = path.join(bin, "libmpv-2.dll");
if (!existsSync(library) || sha256(readFileSync(library)) !== LIBRARY_SHA256) {
  console.log(`downloading ${ARCHIVE}`);
  const response = await fetch(ARCHIVE);
  if (!response.ok) throw new Error(`libmpv: HTTP ${response.status}`);
  const data = Buffer.from(await response.arrayBuffer());
  if (sha256(data) !== ARCHIVE_SHA256) throw new Error("libmpv: the archive is not the one expected");
  const unpacked = path.join(bin, "unpacked");
  rmSync(unpacked, { recursive: true, force: true });
  mkdirSync(unpacked);
  const archive = path.join(unpacked, "mpv.7z");
  writeFileSync(archive, data);
  // Windows' own tar reads 7z.
  execFileSync(path.join(process.env.SystemRoot, "System32/tar.exe"), ["-xf", archive, "-C", unpacked, "libmpv-2.dll"]);
  if (sha256(readFileSync(path.join(unpacked, "libmpv-2.dll"))) !== LIBRARY_SHA256) throw new Error("libmpv: the library is not the one expected");
  renameSync(path.join(unpacked, "libmpv-2.dll"), library);
  rmSync(unpacked, { recursive: true, force: true });
}
console.log(`mpv is ready in ${bin}`);
