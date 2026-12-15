import type { BuiltInSource } from "./types";
import { yummy } from "./yummy";

const SOURCES = new Map<string, BuiltInSource>([yummy].map((source) => [source.id, source]));

export function builtInImplementation(id: string): BuiltInSource | null {
  return SOURCES.get(id) ?? null;
}

/** The built-in source whose players this extension package opens, if it is such a package. */
export function builtInOfVideoPackage(packageName: string | null | undefined): BuiltInSource | null {
  return [...SOURCES.values()].find((source) => source.videoPackage === packageName) ?? null;
}
