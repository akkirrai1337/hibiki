import type { HibikiApi } from "@shared/hibikiApi";
import { IPC } from "@shared/ipc";
import type { InstalledVersions, MarketplaceExtension, SourceInfo } from "@shared/types";
import { isApkSource, type ExtensionRuntime } from "../extensions/runtime";
import { builtInImplementation } from "../builtin";
import { logger } from "../logger";
import { getPlatform } from "../platform";

/** Tells the renderer its picture of what's installed is out of date. Sent after every mutation
 * rather than left to each caller, since forgetting one is invisible until someone notices a
 * screen showing an update that has already been applied. */
function notifyChanged(): void {
  getPlatform().events.emit(IPC.sourcesChanged);
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Installing, updating and removing sources: the parts of `window.hibiki.sources` that change
 * what is installed. */
export function createExtensionsApi(runtime: ExtensionRuntime): Pick<HibikiApi["sources"], "install" | "uninstall" | "installedVersions"> {
  return {
    async install(extension: MarketplaceExtension): Promise<SourceInfo[]> {
      const previous = runtime.installedVersions().get(extension.id);
      const what = `${extension.id} ${previous ? `${previous} -> ` : ""}${extension.version}${extension.apkPackage ? " (APK)" : ""}`;
      try {
        const sources = await installExtension(extension);
        logger.info("sources", `${previous ? "updated" : "installed"} ${what}`);
        return sources;
      } catch (error) {
        logger.warn("sources", `could not ${previous ? "update" : "install"} ${what}: ${errorText(error)}`);
        throw error;
      }
    },

    installedVersions: async (): Promise<InstalledVersions> => ({ sources: Object.fromEntries(runtime.installedVersions()) }),

    async uninstall(id: string): Promise<SourceInfo[]> {
      const sources = await uninstallExtension(id);
      logger.info("sources", `removed ${id}`);
      return sources;
    },
  };

  async function installExtension(extension: MarketplaceExtension): Promise<SourceInfo[]> {
    // Part of the app: there is nothing to download, only to switch on.
    if (builtInImplementation(extension.id)) {
      await runtime.setBuiltInEnabled(extension.id, true);
      notifyChanged();
      return runtime.list();
    }
    if (!extension.apkPackage) throw new Error(`"${extension.id}" is not an APK source; JS sources are no longer supported`);
    const port = getPlatform().apkSources;
    if (!port) throw new Error("APK sources are not available in this build");
    await port.install(extension.manifestUrl, extension.apkPackage);
    await runtime.claimPackage(extension.apkPackage);
    await runtime.reload();
    notifyChanged();
    return runtime.list();
  }

  async function uninstallExtension(id: string): Promise<SourceInfo[]> {
    if (builtInImplementation(id)) {
      await runtime.setBuiltInEnabled(id, false);
      notifyChanged();
      return runtime.list();
    }
    const apkPackage = isApkSource(id) ? runtime.apkPackageOf(id) : null;
    if (!apkPackage) throw new Error(`Unknown source: ${id}`);
    // The whole package goes: its other sources (a mirror, say) were installed with it.
    await getPlatform().apkSources?.uninstall(apkPackage);
    await runtime.reload();
    notifyChanged();
    return runtime.list();
  }
}
