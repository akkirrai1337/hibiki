import { useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { AnimatePresence, motion } from "motion/react";
import { Bell, Clapperboard, MessageSquare, Star } from "lucide-react";
import type { SourceNotification, StoredEpisodeNotice } from "@shared/types";
import { MobilePageHeader } from "@/components/MobilePageHeader";
import { ErrorBanner } from "@/components/ErrorBanner";
import { cn } from "@/lib/cn";
import { hibiki } from "@/lib/hibiki";
import { isMobile } from "@/lib/mobile";
import { useOpenNotification, useSiteNotifications } from "@/lib/siteNotifications";
import { formatDate } from "@/lib/dateFormat";
import { noticeText, useEpisodeNotices } from "@/lib/newEpisodes";

/** One list for both: what the app's own checks found, and the signed-in site's notices. */
type Entry = { kind: "site"; at: number; item: SourceNotification } | { kind: "episode"; at: number; item: StoredEpisodeNotice };

const KIND_ICONS: Record<SourceNotification["kind"], typeof Bell> = { episode: Clapperboard, comment: MessageSquare, review: Star };

/** Both lists as one, newest first, with what the bell and the screen need around them. */
function useNotificationFeed(onOpened?: () => void) {
  const navigate = useNavigate();
  const site = useSiteNotifications();
  const episodes = useEpisodeNotices();
  const openNotification = useOpenNotification();
  const { account } = site;
  const available = !!account || !!hibiki.newEpisodes;
  const entries: Entry[] = [
    ...(account ? site.items.map((item): Entry => ({ kind: "site", at: item.createdAt, item })) : []),
    ...episodes.items.map((item): Entry => ({ kind: "episode", at: item.createdAt, item })),
  ].sort((a, b) => b.at - a.at);
  const unread = (account ? site.unread : 0) + episodes.unread;
  const readAll = () => {
    if (account) site.markRead(site.items.filter((item) => !item.read).map((item) => item.id));
    episodes.markRead(episodes.items.filter((item) => !item.read).map((item) => item.id));
  };
  const lists = [...(account ? [site.list] : []), ...(hibiki.newEpisodes ? [episodes.list] : [])];
  const failed = lists.find((list) => list.isError);
  const loading = entries.length === 0 && lists.some((list) => list.isPending);
  const open = (entry: Entry) => {
    onOpened?.();
    if (entry.kind === "site") {
      if (!entry.item.read) site.markRead([entry.item.id]);
      if (account) void openNotification(account.source.id, entry.item);
      return;
    }
    const notice = entry.item;
    if (!notice.read) episodes.markRead([notice.id]);
    void navigate({ to: "/watch/$sourceId/$animeId/$groupId/$episodeId", params: { sourceId: notice.sourceId, animeId: notice.animeId, groupId: notice.groupId, episodeId: notice.episodeId } });
  };
  return { available, hasAccount: !!account, entries, unread, readAll, failed, loading, open };
}

type Feed = ReturnType<typeof useNotificationFeed>;

function ReadAllButton({ feed }: { feed: Feed }) {
  const { t } = useTranslation();
  if (feed.unread === 0) return null;
  return (
    <button type="button" onClick={feed.readAll} className="text-xs font-semibold text-muted transition-colors hover:text-text mobile:-my-2 mobile:px-2 mobile:py-2 mobile:text-[13px]">
      {t("notifications.readAll")}
    </button>
  );
}

function NotificationList({ feed }: { feed: Feed }) {
  const { t } = useTranslation();
  return (
    <>
      {feed.failed && <ErrorBanner className="m-2" message={(feed.failed.error as Error).message} onRetry={() => void feed.failed!.refetch()} />}
      {feed.loading && <p className="px-3 py-6 text-center text-sm text-muted">{t("notifications.loading")}</p>}
      {!feed.loading && !feed.failed && feed.entries.length === 0 && (
        <p className="px-3 py-8 text-center text-sm leading-relaxed text-muted">{t(feed.hasAccount ? "notifications.empty" : "notifications.emptyEpisodes")}</p>
      )}
      {sectionsOf(feed.entries).map((section) => (
        <section key={section.key}>
          <h3 className="px-2.5 pb-1 pt-3 text-xs font-semibold uppercase tracking-wide text-muted first:pt-1 mobile:px-3">{t(`notifications.sections.${section.key}`)}</h3>
          {section.entries.map((entry) => entry.kind === "site"
            ? <NotificationRow key={`site-${entry.item.id}`} item={entry.item} onOpen={() => feed.open(entry)} />
            : <EpisodeNoticeRow key={`episode-${entry.item.id}`} item={entry.item} onOpen={() => feed.open(entry)} />)}
        </section>
      ))}
    </>
  );
}

/**
 * The bell: in the desktop title bar, and over the top of the phone's home page. One list, newest first,
 * of the new episodes the app's own checks found (core/newEpisodes, kept a month) and, while someone is
 * signed in to a source whose site has notices, of those. On the desktop it drops down under the bell;
 * on the phone it is a screen of its own (NotificationsPage).
 */
export function NotificationsButton({ variant, className }: { variant: "titlebar" | "floating"; className?: string }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const feed = useNotificationFeed(() => setOpen(false));
  if (!feed.available) return null;
  const unread = feed.unread;

  const toggle = () => {
    // The system asks once, and here it is clear what for.
    if (!open) void hibiki.newEpisodes?.ensurePermission?.().catch(() => undefined);
    if (isMobile) void navigate({ to: "/notifications" });
    else setOpen(!open);
  };

  return (
    <div className={cn("relative flex shrink-0 items-center", className)}>
      <button
        type="button"
        onClick={toggle}
        aria-label={unread > 0 ? t("notifications.titleUnread", { count: unread }) : t("notifications.title")}
        aria-expanded={isMobile ? undefined : open}
        title={variant === "titlebar" ? t("notifications.title") : undefined}
        className={cn(
          "relative flex items-center justify-center rounded-full",
          variant === "floating" && "h-10 w-10 bg-black/60 text-white ring-1 ring-white/10 backdrop-blur-md active:bg-black/80",
          variant === "titlebar" && "app-no-drag h-7 w-7 text-muted transition-colors hover:bg-text/10 hover:text-text",
        )}
      >
        <Bell className={variant === "titlebar" ? "h-[15px] w-[15px]" : "h-[18px] w-[18px]"} strokeWidth={2.1} />
        {unread > 0 && (
          <span
            className={cn(
              "absolute -right-0.5 -top-0.5 flex items-center justify-center rounded-full bg-accent-solid px-1 font-bold tabular-nums text-accent-solid-fg",
              variant === "titlebar" ? "h-3.5 min-w-3.5 text-[9px]" : "h-[18px] min-w-[18px] text-[10px]",
            )}
          >
            {unread > 49 ? "49+" : unread}
          </span>
        )}
      </button>

      {!isMobile && (
        <AnimatePresence>
          {open && (
            <>
              <div className="app-no-drag fixed inset-0 z-40" onClick={() => setOpen(false)} />
              <motion.div
                initial={{ opacity: 0, y: -4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ type: "spring", stiffness: 500, damping: 45 }}
                className="app-no-drag absolute right-0 top-9 z-50 flex w-[380px] flex-col overflow-hidden rounded-2xl border border-border bg-surface shadow-2xl"
              >
                <div className="flex items-center justify-between gap-3 px-4 pb-2 pt-3.5 text-sm font-bold text-text">
                  <span>{t("notifications.title")}</span>
                  <ReadAllButton feed={feed} />
                </div>
                <div className="max-h-[min(68vh,560px)] overflow-y-auto px-1.5 pb-1.5"><NotificationList feed={feed} /></div>
              </motion.div>
            </>
          )}
        </AnimatePresence>
      )}
    </div>
  );
}

/** The phone's notifications screen, opened from the bell on the home page. */
export function NotificationsPage() {
  const { t } = useTranslation();
  const feed = useNotificationFeed();
  return (
    <div className="min-h-full bg-app-bg px-4 pb-6 pt-4">
      <MobilePageHeader title={t("notifications.title")} parent="/" actions={<ReadAllButton feed={feed} />} />
      <div className="-mx-1.5"><NotificationList feed={feed} /></div>
    </div>
  );
}

function NotificationRow({ item, onOpen }: { item: SourceNotification; onOpen: () => void }) {
  const { t, i18n } = useTranslation();
  const Icon = KIND_ICONS[item.kind];
  return (
    <button type="button" onClick={onOpen} className="flex w-full items-start gap-3 rounded-xl px-2.5 py-2.5 text-left transition-colors hover:bg-text/6 active:bg-text/8 mobile:px-3 mobile:py-3">
      <span className={cn("mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-text/[.07]", item.read ? "text-muted opacity-60" : "text-text")}>
        <Icon className="h-4 w-4" strokeWidth={2} />
      </span>
      <span className={cn("min-w-0 flex-1", item.read && "opacity-60")}>
        {item.title && <span className={cn("line-clamp-2 text-sm text-text", item.read ? "font-medium" : "font-semibold")}>{item.title}</span>}
        {item.text && <span className="mt-0.5 line-clamp-3 whitespace-pre-line text-[13px] leading-snug text-muted">{item.text}</span>}
        <span className="mt-1 block text-xs text-muted">{formatWhen(item.createdAt, i18n.language)}</span>
      </span>
      {!item.read && <span role="img" aria-label={t("notifications.unread")} className="mt-2 h-2 w-2 shrink-0 rounded-full bg-accent" />}
    </button>
  );
}

/** A new episode the app's own checks found: the title's poster, which episodes in which dub. */
function EpisodeNoticeRow({ item, onOpen }: { item: StoredEpisodeNotice; onOpen: () => void }) {
  const { t, i18n } = useTranslation();
  const [posterFailed, setPosterFailed] = useState(false);
  return (
    <button type="button" onClick={onOpen} className="flex w-full items-start gap-3 rounded-xl px-2.5 py-2.5 text-left transition-colors hover:bg-text/6 active:bg-text/8 mobile:px-3 mobile:py-3">
      <span className="mt-0.5 flex h-12 w-8 shrink-0 items-center justify-center overflow-hidden rounded-md bg-text/[.07] text-muted">
        {item.posterUrl && !posterFailed
          ? <img src={item.posterUrl} alt="" loading="lazy" onError={() => setPosterFailed(true)} className={cn("h-full w-full object-cover", item.read && "opacity-40 grayscale-[.6]")} />
          : <Clapperboard className="h-4 w-4" strokeWidth={2} />}
      </span>
      <span className={cn("min-w-0 flex-1", item.read && "opacity-60")}>
        <span className={cn("line-clamp-2 text-sm text-text", item.read ? "font-medium" : "font-semibold")}>{item.title}</span>
        <span className="mt-0.5 line-clamp-2 text-[13px] leading-snug text-muted">{noticeText(item)}</span>
        <span className="mt-1 block text-xs text-muted">{formatWhen(item.createdAt, i18n.language)}</span>
      </span>
      {!item.read && <span role="img" aria-label={t("notifications.unread")} className="mt-2 h-2 w-2 shrink-0 rounded-full bg-accent" />}
    </button>
  );
}

/** Today, the last seven days, and the rest - the list's sections, in that order, empty ones left out. */
function sectionsOf(entries: Entry[], now = new Date()): Array<{ key: "today" | "week" | "earlier"; entries: Entry[] }> {
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const weekAgo = startOfToday - 6 * 24 * 60 * 60 * 1000;
  const sections = [
    { key: "today" as const, entries: entries.filter((entry) => entry.at >= startOfToday) },
    { key: "week" as const, entries: entries.filter((entry) => entry.at < startOfToday && entry.at >= weekAgo) },
    { key: "earlier" as const, entries: entries.filter((entry) => entry.at < weekAgo) },
  ];
  return sections.filter((section) => section.entries.length > 0);
}

/** Today's as how long ago ("40 min ago"), the date for the rest. */
function formatWhen(at: number, language: string): string {
  const date = new Date(at);
  const now = new Date();
  if (date.toDateString() === now.toDateString()) {
    const minutes = Math.max(0, Math.round((now.getTime() - at) / 60000));
    const relative = new Intl.RelativeTimeFormat(language, { numeric: "auto", style: "short" });
    return minutes < 1 ? relative.format(0, "second") : minutes < 60 ? relative.format(-minutes, "minute") : relative.format(-Math.floor(minutes / 60), "hour");
  }
  return formatDate(date, language, { day: "numeric", month: "short", ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }) });
}
