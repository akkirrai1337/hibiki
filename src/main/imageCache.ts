// Only public artwork hosts. Never override a server policy or cache a personalized response.
const publicHosts = new Set(["cdn.myanimelist.net", "s4.anilist.co", "wsrv.nl", "images.metahub.space", "shikimori.one", "desu.shikimori.one", "shikimori.io", "desu.shikimori.io"]);
export function imageCachePolicy(url: string, headers: Record<string, string[]>) {
  const parsed = new URL(url);
  if (parsed.protocol !== "https:" || !publicHosts.has(parsed.hostname) || parsed.username || parsed.password) return;
  if (Object.keys(headers).some(key => /^(cache-control|pragma|expires|set-cookie|vary)$/i.test(key))) return;
  if (!Object.entries(headers).some(([key, values]) => key.toLowerCase() === "content-type" && values[0]?.startsWith("image/"))) return;
  return "private, max-age=604800";
}
