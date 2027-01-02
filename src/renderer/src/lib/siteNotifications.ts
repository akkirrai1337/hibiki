// What a source's site tells its signed-in account (new episodes of the dubs it follows, answers to its
// comments): the list behind the bell, and on the phone the system notices about what is new in it.
import { useEffect, useMemo } from "react";
import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import type { SourceInfo, SourceNotification } from "@shared/types";
import { hibiki } from "@/lib/hibiki";
import i18n from "@/lib/i18n";
import { log } from "@/lib/log";
import { useNewEpisodesPrefs } from "@/lib/newEpisodes";

const POLL_MS = 5 * 60_000;
/** When the newest notice this device has already told of was made, per account. */
const TOLD_KEY = "hibiki-site-notices";

/** The source whose site has notices for whoever is signed in to it; null when there is none. */
export function useNotifyingAccount(): { source: SourceInfo; accountId: string } | null {
  const sources = useQuery({ queryKey: ["sources"], queryFn: () => hibiki.sources.list() });
  const candidates = sources.data?.filter((candidate) => candidate.capabilities.includes("NOTIFICATIONS")) ?? [];
  const accounts = useQueries({ queries: candidates.map((source) => ({
    queryKey: ["sourceAccount", source.id],
    queryFn: () => hibiki.sources.account.get(source.id),
    staleTime: 5 * 60_000,
  })) });
  const signedIn = accounts.findIndex((account) => !!account.data?.id);
  const source = candidates[signedIn];
  const accountId = accounts[signedIn]?.data?.id;
  return useMemo(() => (source && accountId ? { source, accountId } : null), [source, accountId]);
}

export function useSiteNotifications() {
  const account = useNotifyingAccount();
  const queryClient = useQueryClient();
  const queryKey = ["siteNotifications", account?.source.id, account?.accountId];
  const list = useQuery({
    queryKey,
    queryFn: () => hibiki.sources.notifications.list(account!.source.id),
    enabled: !!account,
    refetchInterval: POLL_MS,
    // The phone's system notices come from this very poll, and matter most while the app is off the screen.
    refetchIntervalInBackground: true,
    refetchOnWindowFocus: true,
  });
  const read = useMutation({
    mutationFn: (ids: string[]) => hibiki.sources.notifications.read(account!.source.id, ids),
    onMutate: (ids) => {
      queryClient.setQueryData<SourceNotification[]>(queryKey, (items) => items?.map((item) => (ids.includes(item.id) ? { ...item, read: true } : item)));
    },
    onError: () => void queryClient.invalidateQueries({ queryKey }),
  });
  const items = list.data ?? [];
  const markRead = (ids: string[]) => {
    if (ids.length > 0) read.mutate(ids);
  };
  return { account, list, items, unread: items.filter((item) => !item.read).length, markRead };
}

/** The app's own id of the title a notice is about: the site's link names it by its address instead. */
async function titleIdOf(sourceId: string, item: SourceNotification): Promise<string | null> {
  if (!item.animeId) return null;
  return (await hibiki.sources.getById(sourceId, item.animeId, { extras: false })).id;
}

/** Opens what a notice is about: its title here, or its page on the site when it is about no title. */
export function useOpenNotification() {
  const navigate = useNavigate();
  return async (sourceId: string, item: SourceNotification) => {
    const animeId = await titleIdOf(sourceId, item).catch(() => null);
    if (animeId) await navigate({ to: "/anime/$sourceId/$animeId", params: { sourceId, animeId } });
    else if (item.url) window.open(item.url, "_blank", "noreferrer");
  };
}

/** Whether this device already watches the title for new episodes itself (core/newEpisodes). */
async function watchedByBell(sourceId: string, animeId: string): Promise<boolean> {
  if (!hibiki.newEpisodes || !useNewEpisodesPrefs.getState().enabled) return false;
  const bell = await hibiki.newEpisodes.getBell(sourceId, animeId);
  if (bell !== "auto") return bell === "on";
  const entry = (await hibiki.library.list()).find((item) => item.sourceId === sourceId && item.animeId === animeId);
  return entry?.category === "watching" && entry.anime.status === "ongoing";
}

function readTold(): Record<string, number> {
  try {
    return (JSON.parse(localStorage.getItem(TOLD_KEY) ?? "{}") as Record<string, number> | null) ?? {};
  } catch {
    return {};
  }
}

async function tell(sourceId: string, sourceName: string, items: SourceNotification[]): Promise<void> {
  const notices: Array<{ key: string; title: string; text: string; url: string }> = [];
  for (const item of items) {
    const animeId = await titleIdOf(sourceId, item).catch(() => null);
    // The same episode would be announced twice.
    if (animeId && item.kind === "episode" && (await watchedByBell(sourceId, animeId))) continue;
    notices.push({
      key: `${sourceId}\n#${item.id}`,
      title: item.title || sourceName,
      text: item.text,
      url: animeId ? `hibiki://title/${encodeURIComponent(sourceId)}/${encodeURIComponent(animeId)}` : "hibiki://open",
    });
  }
  if (notices.length === 0) return;
  const shown = await hibiki.newEpisodes!.notify!(notices, {
    channel: "site",
    channelName: i18n.t("notifications.channel", { source: sourceName }),
    summary: i18n.t("notifications.summary", { count: notices.length }),
  });
  log.info("account", `${notices.length} site notice(s)${shown ? "" : " - not shown: notifications are not allowed"}`);
}

/** Phone: a system notice for each new unread one. What was there at the first look is not news. */
export function useSystemSiteNotices(): void {
  const { account, list } = useSiteNotifications();
  const items = list.data;
  useEffect(() => {
    if (!account || !items || !hibiki.newEpisodes?.notify) return;
    const key = `${account.source.id}:${account.accountId}`;
    const told = readTold();
    const since: number | undefined = told[key];
    const newest = items.reduce((latest, item) => Math.max(latest, item.createdAt), since ?? 0);
    if (newest === since) return;
    const fresh = since === undefined ? [] : items.filter((item) => !item.read && item.createdAt > since);
    localStorage.setItem(TOLD_KEY, JSON.stringify({ ...told, [key]: newest }));
    if (fresh.length > 0) void tell(account.source.id, account.source.name, fresh).catch((error: unknown) => log.warn("account", "site notices failed:", error));
  }, [account, items]);
}
