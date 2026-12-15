// Which built-in sources are switched on here. Kept in a file of its own beside the database: it is
// read before anything else asks for the list of sources.
import { logger } from "../logger";
import { getPlatform } from "../platform";

export interface BuiltInState {
  /** Absent until the person, or something acting for them, chose. */
  enabled?: boolean;
  /** The video extension was installed by the app, so it is the app's to hide, update and remove. */
  ownsVideo?: boolean;
  /** When the video extension was last compared with its repository. */
  videoCheckedAt?: number;
}

const FILE = "built-in-sources.json";
const file = () => getPlatform().files.join(getPlatform().paths.userData, FILE);
let writing: Promise<unknown> = Promise.resolve();

async function readAll(): Promise<Record<string, BuiltInState>> {
  const { files } = getPlatform();
  try {
    if (!(await files.exists(file()))) return {};
    return (JSON.parse(await files.readText(file())) as Record<string, BuiltInState> | null) ?? {};
  } catch (error) {
    logger.warn("sources", `built-in sources' state unreadable: ${String(error)}`);
    return {};
  }
}

export async function readBuiltInState(id: string): Promise<BuiltInState> {
  await writing;
  return (await readAll())[id] ?? {};
}

/** One change after another: two at once must not both start from the same old state. */
export function updateBuiltInState(id: string, change: BuiltInState): Promise<void> {
  const next = writing.then(async () => {
    const all = await readAll();
    await getPlatform().files.writeText(file(), JSON.stringify({ ...all, [id]: { ...all[id], ...change } }));
  });
  writing = next.catch(() => undefined);
  return next;
}

/**
 * Whether a source nobody has chosen about is on: YummyAnime is in Russian, so it is on where the
 * system is too. Someone who had it installed from the repository keeps it either way.
 */
export function enabledByDefault(sourceLang: string | null | undefined, systemLanguage: string | undefined, wasInstalled: boolean): boolean {
  return wasInstalled || (!!sourceLang && systemLanguage?.toLowerCase().split(/[-_]/)[0] === sourceLang);
}
