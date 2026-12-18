/** Ids of the platform's native sources (ApkSourcesPort) - never a JS source's. */
export function isApkSource(sourceId: string): boolean {
  return sourceId.startsWith("apk:");
}
