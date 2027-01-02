interface ResumeVersion {
  device: string;
  revision: number;
  positionMs: number;
  durationMs: number;
}

export const MAX_HISTORY_THUMBNAIL_DRIFT_MS = 6_000;

export function thumbnailMatchesPosition(frameMs: number, positionMs: number): boolean {
  return Number.isFinite(frameMs) && frameMs >= 0 && Math.abs(frameMs - positionMs) <= Math.min(MAX_HISTORY_THUMBNAIL_DRIFT_MS, positionMs);
}

interface ResumeState {
  versionByDevice: Map<string, number>;
  positions: ResumeVersion[];
}

function readResumeState(raw: string | null | undefined): ResumeState {
  const empty = { versionByDevice: new Map<string, number>(), positions: [] };
  if (!raw) return empty;
  try {
    const parsed = JSON.parse(raw) as { versions?: Array<[string, number]>; positions?: ResumeVersion[] };
    if (!Array.isArray(parsed.versions) || !Array.isArray(parsed.positions)) return empty;
    const versionByDevice = new Map<string, number>();
    for (const pair of parsed.versions) {
      if (Array.isArray(pair) && typeof pair[0] === "string" && Number.isSafeInteger(pair[1]) && pair[1] > 0) {
        versionByDevice.set(pair[0], pair[1]);
      }
    }
    const positions = parsed.positions.filter((version) => typeof version?.device === "string"
      && versionByDevice.get(version.device) === version.revision && Number.isFinite(version.positionMs)
      && version.positionMs >= 0 && Number.isFinite(version.durationMs) && version.durationMs >= 0);
    return { versionByDevice, positions };
  } catch {
    return empty;
  }
}

function encodeResumeState(state: ResumeState): string | null {
  if (state.positions.length === 0) return null;
  const order = (left: string, right: string) => left < right ? -1 : left > right ? 1 : 0;
  return JSON.stringify({
    versions: [...state.versionByDevice].sort(([a], [b]) => order(a, b)),
    positions: [...state.positions].sort((a, b) => order(a.device, b.device)),
  });
}

export function saveResumePosition(raw: string | null | undefined, device: string, positionMs: number, durationMs: number, basis = raw): string | null {
  const { versionByDevice, positions } = readResumeState(raw);
  const observed = readResumeState(basis).versionByDevice;
  const revision = (versionByDevice.get(device) ?? 0) + 1;
  versionByDevice.set(device, revision);
  const unseen = positions.filter((entry) => entry.device !== device && (observed.get(entry.device) ?? 0) < entry.revision);
  return encodeResumeState({ versionByDevice, positions: [...unseen, { device, revision, positionMs, durationMs }] });
}

/** A position supersedes a version only when the saving device had already observed it. */
export function mergeResumePositions(local: string | null | undefined, incoming: string | null | undefined): ResumeState {
  const a = readResumeState(local);
  const b = readResumeState(incoming);
  const versionByDevice = new Map(a.versionByDevice);
  for (const [device, revision] of b.versionByDevice) versionByDevice.set(device, Math.max(versionByDevice.get(device) ?? 0, revision));
  const positions = new Map<string, ResumeVersion>();
  function include(state: ResumeState, other: ResumeState) {
    for (const version of state.positions) {
      if ((other.versionByDevice.get(version.device) ?? 0) >= version.revision
        && !other.positions.some((candidate) => candidate.device === version.device && candidate.revision === version.revision)) continue;
      const existing = positions.get(version.device);
      if (!existing || version.revision > existing.revision || (version.revision === existing.revision
        && (version.positionMs > existing.positionMs || (version.positionMs === existing.positionMs && version.durationMs > existing.durationMs)))) {
        positions.set(version.device, version);
      }
    }
  }
  include(a, b);
  include(b, a);
  return { versionByDevice, positions: [...positions.values()] };
}

export function syncedResumePosition(local: { resumeState?: string | null; positionMs: number; durationMs: number }, incoming: typeof local) {
  const merged = mergeResumePositions(local.resumeState, incoming.resumeState);
  const matches = (row: typeof local) => merged.positions.some((entry) => entry.positionMs === row.positionMs && entry.durationMs === row.durationMs);
  return { encoded: encodeResumeState(merged), localMatches: matches(local), incomingMatches: matches(incoming) };
}

export function resumePositionOptions(raw: string | null | undefined): number[] {
  return [...new Set(readResumeState(raw).positions.map(({ positionMs, durationMs }) =>
    durationMs > 0 && positionMs >= durationMs ? 0 : positionMs))].sort((a, b) => a - b);
}
