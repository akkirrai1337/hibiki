// How the add dialog learns why a repository was not added (core/api/repositories.ts,
// core/marketplace.ts). Errors cross IPC as plain text, so a marker rides in the message for the
// renderer to translate.

const ALREADY_ADDED = "[repository-already-added]";
const SCRIPTS_ONLY = "[repository-scripts-only]";

export function repositoryAlreadyAddedError(url: string): Error {
  return new Error(`Repository is already added: ${url} ${ALREADY_ADDED}`);
}

export function isRepositoryAlreadyAdded(message: string): boolean {
  return message.includes(ALREADY_ADDED);
}

/** A repository of JS sources, which the app no longer runs. */
export function repositoryScriptsOnlyError(): Error {
  return new Error(`This repository holds JS sources, which the app no longer runs ${SCRIPTS_ONLY}`);
}

export function isRepositoryScriptsOnly(message: string): boolean {
  return message.includes(SCRIPTS_ONLY);
}

/** The translation key of the add dialog's text for a refused repository; null for any other error. */
export function repositoryErrorKey(message: string): string | null {
  if (isRepositoryAlreadyAdded(message)) return "sources.repositoriesAlreadyAdded";
  if (isRepositoryScriptsOnly(message)) return "sources.repositoriesScriptsOnly";
  return null;
}
