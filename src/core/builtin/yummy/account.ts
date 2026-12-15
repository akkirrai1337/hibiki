// The account: signing in on the site's own page, its lists, and what watching reports to it.
import type { LibraryCategory, SourceAccount, SourceLibraryEntry } from "@shared/types";
import type { SourceContext } from "../types";
import { callApi, forgetToken, isSignedIn, link, requireAccount, saveToken, SITE_URL, text } from "./api";

const SESSION_COOKIE = "yummy_token";
const ONLINE_HASH_KEY = "online_hash";

// The site's lists by number, as its own client sends them, and the names it answers with.
// Favourites (4) are not a list there but a flag with an endpoint of its own.
export const LISTS: Array<{ category: LibraryCategory; id: number; href: string }> = [
  { category: "watching", id: 0, href: "watch_now" },
  { category: "planned", id: 1, href: "will" },
  { category: "completed", id: 2, href: "watched" },
  { category: "dropped", id: 3, href: "lost" },
  { category: "on_hold", id: 5, href: "postpone" },
];

interface Avatars { big?: string | null; full?: string | null; small?: string | null }
interface Profile { id?: number | null; nickname?: string | null; avatars?: Avatars | null }

export const avatarOf = (avatars: Avatars | null | undefined) => link(avatars?.big || avatars?.full || avatars?.small);

async function profileOf(context: SourceContext): Promise<SourceAccount> {
  const profile = await callApi<Profile | null>(context, "GET", "/profile");
  if (profile?.id === undefined || profile.id === null) throw new Error("YummyAnime returned an unexpected profile");
  const id = String(profile.id);
  // "id<number>" is the profile's address; the bare number would be read as a nickname.
  return { id, name: text(profile.nickname) ?? `id${id}`, avatarUrl: avatarOf(profile.avatars), profileUrl: `${SITE_URL}/users/id${id}` };
}

/** The sign-in window's cookies: one of them is the API's own session token. */
export async function loginWeb(context: SourceContext, cookies: Array<{ name: string; value: string }>): Promise<SourceAccount> {
  const token = cookies.find((cookie) => cookie.name === SESSION_COOKIE)?.value;
  if (!token) throw new Error("YummyAnime did not set its session cookie");
  saveToken(context, token);
  try {
    return await profileOf(context);
  } catch (error) {
    // A token that cannot read its own profile is no session.
    forgetToken(context);
    throw error;
  }
}

export async function logout(context: SourceContext): Promise<boolean> {
  if (!isSignedIn(context)) return true;
  // Signed out here whether or not the site hears of it.
  await callApi(context, "POST", "/profile/logout").catch(() => undefined);
  forgetToken(context);
  return true;
}

export async function getAccount(context: SourceContext): Promise<SourceAccount | null> {
  return isSignedIn(context) ? profileOf(context) : null;
}

interface ListItem {
  anime_id: number;
  title?: string | null;
  poster?: { medium?: string | null; big?: string | null; small?: string | null } | null;
  user?: { rating?: number | null; list?: { is_fav?: boolean | number | null; list?: { href?: string | null } | null } | null } | null;
}

const PAGE = 100;
/** No real library is this long; a list that never ends is a fault somewhere. */
const MAX_LISTED = 5000;

export async function listLibrary(context: SourceContext): Promise<SourceLibraryEntry[]> {
  requireAccount(context);
  const { id } = await profileOf(context);
  const out: SourceLibraryEntry[] = [];
  for (let offset = 0; offset < MAX_LISTED; offset += PAGE) {
    const items = (await callApi<ListItem[] | null>(context, "GET", `/users/${encodeURIComponent(id)}/lists?limit=${PAGE}&offset=${offset}`)) ?? [];
    for (const item of items) {
      const state = item.user?.list;
      const href = state?.list?.href;
      if (!state?.is_fav && !href) continue;
      out.push({
        animeId: String(item.anime_id),
        title: text(item.title) ?? undefined,
        posterUrl: link(item.poster?.medium || item.poster?.big || item.poster?.small),
        // One category a title here, and a favourite is the more specific one. A list this app has no
        // column for still means the title is in the library.
        category: state?.is_fav ? "favorite" : LISTS.find((list) => list.href === href)?.category ?? "planned",
        rating: item.user?.rating || null,
      });
    }
    if (items.length < PAGE) break;
  }
  return out;
}

export async function syncLibraryEntry(context: SourceContext, request: { animeId: string; category: string | null; rating?: number | null }): Promise<boolean> {
  requireAccount(context);
  const path = `/anime/${encodeURIComponent(request.animeId)}`;
  const list = LISTS.find(({ category }) => category === request.category);
  if (request.category === "favorite") await callApi(context, "PUT", `${path}/list/fav`, {});
  else if (list) await callApi(context, "PUT", `${path}/list`, { list: list.id });
  // Out of the library here is out of it there; a title that was in no list answers with an error.
  else await callApi(context, "DELETE", `${path}/list`).catch(() => undefined);
  if (request.rating !== null && request.rating !== undefined) await callApi(context, "PUT", `${path}/rate`, { rate: Number(request.rating) });
  return true;
}

/** One episode's watching: the seconds really played, which is what the profile's minutes are counted from. */
export async function reportPlayback(
  context: SourceContext,
  request: { videoId: string; positionSeconds: number; durationSeconds: number; watchedSeconds: number[] },
): Promise<boolean> {
  requireAccount(context);
  if (!request.videoId) throw new Error("This episode has no YummyAnime video id");
  if (!request.watchedSeconds?.length) return false;
  await callApi(context, "PUT", `/video/${encodeURIComponent(request.videoId)}`, {
    time: Math.floor(request.positionSeconds || 0),
    duration: Math.round(request.durationSeconds || 0),
    times: request.watchedSeconds,
  });
  return true;
}

/** Online today, which the day streak counts. The id stays the same: a new one each time would be a new visitor. */
export async function pingOnline(context: SourceContext): Promise<boolean> {
  requireAccount(context);
  let hash = context.storage.get(ONLINE_HASH_KEY);
  if (!hash) {
    hash = `hibiki-${Date.now()}-${Math.floor(Math.random() * 1e9)}`;
    context.storage.set(ONLINE_HASH_KEY, hash);
  }
  await callApi(context, "POST", "/profile/online", { hash });
  return true;
}
