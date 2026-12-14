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

// --- a page that is not what the source expected --------------------------------------------------
// A source that fails after its site answered with something else (a check nobody knows, a sign-in
// page, a block) says little about it in its own words - hdrezka's extension blames "a missing
// sign-in" for a bot check. The native side (NetworkFailureLog.kt) appends the last page the source's
// requests got to the error; the app shows that page's address, status and title, and offers to open
// the site (BrowserPort.openSite) rather than guess what it is.

export interface SitePage {
  url: string;
  status: number;
  title: string | null;
}

// What the native side appends: ` [hibiki-page:{"url":…,"status":200,"title":…}]`, last in the message.
const NATIVE_PAGE = /\s*\[hibiki-page:(\{.*\})\]\s*$/s;
const SITE_MARKER = /\[site-check:([^\]\s]+)\]/;

/** An error's own text and, when the native side added one, the last page the source's requests got. */
export function splitNativePage(message: string): { text: string; page: SitePage | null } {
  const found = message.match(NATIVE_PAGE);
  if (!found) return { text: message, page: null };
  const text = message.slice(0, found.index).trim();
  try {
    const raw = JSON.parse(found[1]) as Partial<SitePage>;
    if (typeof raw.url !== "string" || !URL.canParse(raw.url) || typeof raw.status !== "number") return { text, page: null };
    return { text, page: { url: raw.url, status: raw.status, title: typeof raw.title === "string" && raw.title ? raw.title : null } };
  } catch {
    return { text, page: null };
  }
}

/**
 * The page to open for the person: the page itself when it was a document (it has a title), else the
 * site's front page - an ajax endpoint that answered 403 shows nothing useful in a window.
 */
export function pageToOpen(page: SitePage): string {
  return page.title ? page.url : `${new URL(page.url).origin}/`;
}

export function siteCheckError(text: string, page: SitePage): Error {
  const payload = encodeURIComponent(JSON.stringify({ url: pageToOpen(page), status: page.status, title: page.title }));
  return new Error(`${text} [site-check:${payload}]`);
}

/** The page the failed source call ended on, or null for any other error. */
export function siteCheckOf(error: unknown): { url: string; host: string; status: number; title: string | null; message: string } | null {
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  const found = message.match(SITE_MARKER);
  if (!found) return null;
  try {
    const raw = JSON.parse(decodeURIComponent(found[1])) as Partial<SitePage>;
    if (typeof raw.url !== "string" || !URL.canParse(raw.url) || typeof raw.status !== "number") return null;
    return {
      url: raw.url,
      host: new URL(raw.url).hostname,
      status: raw.status,
      title: typeof raw.title === "string" && raw.title ? raw.title : null,
      message: message.replace(SITE_MARKER, "").trim(),
    };
  } catch {
    return null;
  }
}
