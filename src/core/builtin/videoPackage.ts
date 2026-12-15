// The Aniyomi extension that turns a built-in source's player pages into streams: found, installed
// and kept up to date by the app itself, with nothing asked and nothing to manage.
import { IPC } from "@shared/ipc";
import type { SourceInfo } from "@shared/types";
import { logger } from "../logger";
import { DEFAULT_APK_REPOSITORY_URL, fetchRepositoryIndex } from "../marketplace";
import { getPlatform } from "../platform";
import { readBuiltInState, updateBuiltInState } from "./state";
import type { BuiltInSource } from "./types";

type ApkSource = SourceInfo & { packageName: string };

export interface VideoPackageHost {
  apkSource(packageName: string): ApkSource | null;
  reload(): Promise<void>;
}

const CHECK_EVERY_MS = 24 * 60 * 60 * 1000;
const installing = new Map<string, Promise<ApkSource>>();

async function install(source: BuiltInSource, host: VideoPackageHost): Promise<ApkSource> {
  const port = getPlatform().apkSources;
  if (!port) throw new Error("APK sources are not available in this build");
  const present = host.apkSource(source.videoPackage);
  const entry = (await fetchRepositoryIndex(DEFAULT_APK_REPOSITORY_URL)).find((item) => item.apkPackage === source.videoPackage);
  if (!entry) throw new Error(`${source.videoPackage} is not in its repository`);
  if (present?.version !== entry.version) {
    await port.install(entry.manifestUrl, source.videoPackage);
    // One the person had installed themselves stays theirs.
    if (!present) await updateBuiltInState(source.id, { ownsVideo: true });
    await host.reload();
    logger.info("sources", `${source.id}: video extension ${present ? `${present.version} -> ` : ""}${entry.version} installed`);
    getPlatform().events.emit(IPC.sourcesChanged);
  }
  await updateBuiltInState(source.id, { videoCheckedAt: Date.now() });
  const installed = host.apkSource(source.videoPackage);
  if (!installed) throw new Error("The video extension did not load");
  return installed;
}

function installOnce(source: BuiltInSource, host: VideoPackageHost): Promise<ApkSource> {
  const running = installing.get(source.id);
  if (running) return running;
  const started = install(source, host).finally(() => installing.delete(source.id));
  installing.set(source.id, started);
  return started;
}

/** The extension to play through now; a missing one is installed first. */
export function videoSource(source: BuiltInSource, host: VideoPackageHost): Promise<ApkSource> {
  const present = host.apkSource(source.videoPackage);
  return present ? Promise.resolve(present) : installOnce(source, host);
}

/** At startup and on switching the source on: installs the extension, or once a day updates it. */
export async function keepVideoPackage(source: BuiltInSource, host: VideoPackageHost): Promise<void> {
  if (!getPlatform().apkSources) return;
  try {
    if (host.apkSource(source.videoPackage)) {
      const { videoCheckedAt = 0, ownsVideo } = await readBuiltInState(source.id);
      if (!ownsVideo || Date.now() - videoCheckedAt < CHECK_EVERY_MS) return;
    }
    await installOnce(source, host);
  } catch (error) {
    logger.warn("sources", `${source.id}: video extension not installed: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/** The source was switched off: the extension the app brought along goes with it. */
export async function dropVideoPackage(source: BuiltInSource, host: VideoPackageHost): Promise<void> {
  const { ownsVideo } = await readBuiltInState(source.id);
  if (!ownsVideo) return;
  if (host.apkSource(source.videoPackage)) await getPlatform().apkSources?.uninstall(source.videoPackage);
  await updateBuiltInState(source.id, { ownsVideo: false, videoCheckedAt: 0 });
}
