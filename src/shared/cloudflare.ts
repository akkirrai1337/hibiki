// How a source error says "this stopped at Cloudflare's check" (core/extensions/cloudflare.ts) on its
// way to the screen. Errors cross IPC as plain text, so the page to open for the check rides in the
// message itself, behind a marker the renderer looks for to offer the check next to the error.

// Anubis (a proof-of-work wall some sites, hdrezka among them, put in front of browsers) is met and
// passed the same way: its page is answered with 200, but the window that passes it earns a cookie
// bound to that browser's User-Agent just like Cloudflare's clearance.

/**
 * The cookies a passed check leaves, and the only ones the app takes from a check window: Cloudflare's
 * clearance and its bot-management companions, and Anubis's pass (`techaro.lol-anubis-auth-…`, older
 * versions `within.website-x-cmd-anubis-auth`). Nothing else - the app's requests must not start
 * carrying a stranger's session.
 */
export function isClearanceCookie(name: string): boolean {
  return name === "cf_clearance" || name.startsWith("__cf") || name.startsWith("cf_") || name.includes("anubis-auth");
}

const MARKER = /\[cloudflare-check:([^\]\s]+)\]/;

export function cloudflareCheckError(sourceId: string, url: string): Error {
  const host = URL.canParse(url) ? new URL(url).hostname : url;
  return new Error(`Source "${sourceId}" stopped at a Cloudflare check on ${host} [cloudflare-check:${url}]`);
}

/** The page whose check stopped this error's source, or null for any other error. */
export function cloudflareCheckOf(error: unknown): { url: string; host: string } | null {
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  const url = message.match(MARKER)?.[1];
  if (!url || !URL.canParse(url)) return null;
  return { url, host: new URL(url).hostname };
}
