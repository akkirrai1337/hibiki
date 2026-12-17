/** Basic-semver (x.y.z) comparison; a non-matching string never triggers an update prompt. */
export function isExtensionVersionNewer(remoteVersion: string, installedVersion: string): boolean {
  // Guarded rather than trusted, despite the types. These strings come from manifest JSON on disk
  // or from a third-party repository index, so a missing "version" arrives here as undefined and
  // used to throw on .trim() - taking the whole Sources screen down with it. An empty string got
  // through the filter below as well, since Number("") is 0, not NaN: it read as "0.0.0" and had
  // every source permanently offering an update, which is the opposite of what the line above
  // promises.
  if (typeof remoteVersion !== "string" || typeof installedVersion !== "string") return false;
  if (remoteVersion.trim() === "" || installedVersion.trim() === "") return false;
  const remote = remoteVersion.trim().split(".").map(Number).filter((n) => !Number.isNaN(n));
  const installed = installedVersion.trim().split(".").map(Number).filter((n) => !Number.isNaN(n));
  if (remote.length === 0 || installed.length === 0) return false;
  for (let i = 0; i < Math.max(remote.length, installed.length); i++) {
    const comparison = (remote[i] ?? 0) - (installed[i] ?? 0);
    if (comparison !== 0) return comparison > 0;
  }
  return false;
}

export interface UpdatableExtension {
  id: string;
  version: string;
}

/** Whether an installed source has an update waiting. */
export function isExtensionUpdateAvailable(extension: UpdatableExtension, installedVersions: Map<string, string>): boolean {
  const installed = installedVersions.get(extension.id);
  return installed !== undefined && isExtensionVersionNewer(extension.version, installed);
}
