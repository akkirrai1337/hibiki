// The installed sources and resolvers on disk: installing, removing, and what is installed from where.
import { HOST_API, requiredHostApi, supportsHostApi } from "@shared/hostApi";
import type { SourceInfo } from "@shared/types";
import { getPlatform } from "../platform";
import { logger } from "../logger";
import { isRetiredResolver, RETIRED_RESOLVER_IDS, type ResolverManifest } from "./linkResolver";

/** An extension asks for more than this build provides (see shared/hostApi.ts). */
export class HostApiError extends Error {
  constructor(readonly extensionId: string, readonly required: number) {
    super(`"${extensionId}" needs a newer app (extension API ${required}, this app has ${HOST_API})`);
    this.name = "HostApiError";
  }
}

export interface Manifest {
  id: string;
  name: string;
  version: string;
  iconUrl?: string;
  lang?: string;
  isNsfw?: boolean;
  capabilities?: string[];
  resolverDependencies?: string[];
  settings?: SourceInfo["settings"];
  website?: string;
}

export interface InstalledResolverRequirement {
  sourceId: string;
  originUrl: string;
  resolverIds: string[];
}

export interface LoadedExtension {
  manifest: Manifest;
}

/** The runtime's loaded state the store reads, and what it asks the runtime to do. */
export interface ExtensionStoreHost {
  readonly extensions: ReadonlyMap<string, LoadedExtension>;
  readonly origins: ReadonlyMap<string, string>;
  readonly resolvers: ReadonlyMap<string, ResolverManifest>;
  apkSources(): ReadonlyArray<SourceInfo & { packageName: string }>;
  reload(): Promise<void>;
  forgetStorage(sourceId: string): Promise<void>;
}

export class ExtensionStore {
  constructor(
    private readonly extensionsDir: string,
    private readonly host: ExtensionStoreHost,
  ) {}

  get resolversDir(): string {
    return getPlatform().files.join(this.extensionsDir, "resolvers");
  }

  installedVersions(): Map<string, string> {
    return new Map([
      ...[...this.host.extensions].map(([id, { manifest }]): [string, string] => [id, manifest.version]),
      ...this.host.apkSources().map((source): [string, string] => [source.id, source.version]),
    ]);
  }

  /** The package an installed APK source comes in (sources of one package go together). */
  apkPackageOf(sourceId: string): string | null {
    return this.host.apkSources().find((source) => source.id === sourceId)?.packageName ?? null;
  }

  /** Resolvers aren't user-installable, so they never appear in list() - but the Sources screen
   * still has to know their versions to notice that one of them has an update waiting. */
  installedResolverVersions(): Record<string, string> {
    return Object.fromEntries([...this.host.resolvers].map(([id, manifest]) => [id, manifest.version]));
  }

  /** The resolver dependencies that installed sources expect to be present. Keeping this on the
   * runtime means startup repair reads the installed manifest (the actual source contract), not a
   * possibly stale marketplace index entry. */
  installedResolverRequirements(): InstalledResolverRequirement[] {
    const requirements: InstalledResolverRequirement[] = [];
    for (const [sourceId, { manifest }] of this.host.extensions) {
      const resolverIds = [...new Set((manifest.resolverDependencies ?? []).filter((id) => id && !isRetiredResolver(id)))];
      if (resolverIds.length === 0) continue;
      const originUrl = this.originOf(sourceId);
      if (originUrl) requirements.push({ sourceId, originUrl, resolverIds });
    }
    return requirements;
  }

  originPath(id: string): string {
    return getPlatform().files.join(this.extensionsDir, `${id}.origin`);
  }

  originOf(id: string): string | null {
    return this.host.origins.get(id) ?? null;
  }

  /**
   * Writes `<id>.manifest.json` + `<id>.js`, refusing to overwrite an id that was last installed
   * from a *different* repository — without this, a third-party repository could silently replace
   * trusted code published under an id like "animego" the moment anyone reinstalls/updates it.
   * Mirrors the Android app's ScriptExtensionRepository.install origin guard.
   */
  async install(id: string, manifestJson: string, jsPayload: string, originUrl: string): Promise<void> {
    let manifest: { id?: string; hostApi?: unknown };
    try {
      manifest = JSON.parse(manifestJson);
    } catch {
      throw new Error(`Manifest for "${id}" is not valid JSON`);
    }
    if (manifest.id !== id) throw new Error(`Manifest id "${manifest.id}" doesn't match "${id}"`);
    // Checked before anything is written: the installed version stays as it was.
    if (!supportsHostApi(manifest)) throw new HostApiError(id, requiredHostApi(manifest)!);

    const existingOrigin = this.originOf(id);
    if (existingOrigin && existingOrigin !== originUrl) {
      throw new Error(`"${id}" is already installed from a different repository and can't be overwritten`);
    }

    const { files } = getPlatform();
    await files.mkdir(this.extensionsDir);
    await files.writeText(files.join(this.extensionsDir, `${id}.manifest.json`), manifestJson);
    await files.writeText(files.join(this.extensionsDir, `${id}.js`), jsPayload);
    await files.writeText(this.originPath(id), originUrl);
    await this.host.reload();
  }

  /** Installs a player resolver (best-effort dependency of a source, see marketplace.ts) - unlike
   * install(), there's no origin-trust guard here: resolvers aren't user-facing or user-chosen,
   * and a source can freely redeclare/update its own resolverDependencies. */
  async installResolver(id: string, manifestJson: string, jsPayload: string): Promise<void> {
    if (isRetiredResolver(id)) {
      logger.info("resolvers", `skipping retired resolver ${id}`);
      return;
    }
    let manifest: { id?: string; hostApi?: unknown };
    try {
      manifest = JSON.parse(manifestJson);
    } catch {
      throw new Error(`Resolver manifest for "${id}" is not valid JSON`);
    }
    if (manifest.id !== id) throw new Error(`Resolver manifest id "${manifest.id}" doesn't match "${id}"`);
    // The resolver already installed keeps working; the new one waits for an app that can run it.
    if (!supportsHostApi(manifest)) throw new HostApiError(id, requiredHostApi(manifest)!);

    const { files } = getPlatform();
    await files.mkdir(this.resolversDir);
    await files.writeText(files.join(this.resolversDir, `${id}.manifest.json`), manifestJson);
    await files.writeText(files.join(this.resolversDir, `${id}.js`), jsPayload);
    await this.host.reload();
  }

  async removeRetiredResolverFiles(): Promise<void> {
    const { files } = getPlatform();
    for (const id of RETIRED_RESOLVER_IDS) {
      for (const suffix of [".manifest.json", ".js"]) {
        await files.remove(files.join(this.resolversDir, `${id}${suffix}`));
      }
    }
  }

  async uninstall(id: string): Promise<void> {
    // A stored token for a source that is no longer installed is a secret nobody is watching.
    await this.host.forgetStorage(id);
    const { files } = getPlatform();
    for (const suffix of [".manifest.json", ".js", ".origin"]) {
      await files.remove(files.join(this.extensionsDir, `${id}${suffix}`));
    }
    await this.host.reload();
  }
}
