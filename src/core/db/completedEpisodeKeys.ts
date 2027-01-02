export function parseCompletedEpisodeKeys(raw: string | null | undefined): Set<string> {
  if (typeof raw !== "string") return new Set();
  try {
    const entries: unknown = JSON.parse(raw);
    return new Set(Array.isArray(entries) ? entries.filter((key): key is string => typeof key === "string") : []);
  } catch {
    return new Set();
  }
}

export function encodeCompletedEpisodeKeys(keys: Set<string>): string | null {
  return keys.size > 0 ? JSON.stringify([...keys].sort()) : null;
}
