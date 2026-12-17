import { useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { AnimatePresence, motion } from "motion/react";
import { Bell, Clapperboard, MessageSquare, Star } from "lucide-react";
import type { SourceNotification, StoredEpisodeNotice } from "@shared/types";
import { BottomSheet } from "@/components/BottomSheet";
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

/**
 * The bell: in the desktop title bar, and over the top of the phone's home page. One list, newest first,
 * of the new episodes the app's own checks found (core/newEpisodes, kept a month) and, while someone is
 * signed in to a source whose site has notices, of those.
 */
export function NotificationsButton({ variant, className }: { variant: "titlebar" | "floating"; className?: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  const site = useSiteNotifications();
  const episodes = useEpisodeNotices();
  const openNotification = useOpenNotification();
  const { account } = site;
  const hasEpisodes = !!hibiki.newEpisodes;
  if (!account && !hasEpisodes) return null;
  const entries: Entry[] = [
    ...(account ? site.items.map((item): Entry => ({ kind: "site", at: item.createdAt, item })) : []),
    ...episodes.items.map((item): Entry => ({ kind: "episode", at: item.createdAt, item })),
  ].sort((a, b) => b.at - a.at);
  const unread = (account ? site.unread : 0) + episodes.unread;
  const readAll = () => {
    if (account) site.markRead(site.items.filter((item) => !item.read).map((item) => item.id));
    episodes.markRead(episodes.items.filter((item) => !item.read).map((item) => item.id));
  };
  const lists = [...(account ? [site.list] : []), ...(hasEpisodes ? [episodes.list] : [])];
  const failed = lists.find((list) => list.isError);
  const loading = entries.length === 0 && lists.some((list) => list.isPending);

  const toggle = () => {
    // The system asks once, and here it is clear what for.
    if (!open) void hibiki.newEpisodes?.ensurePermission?.().catch(() => undefined);
    setOpen(!open);
  };
  const header = (
    <div className="flex items-center justify-between gap-3">
      <span>{t("notifications.title")}</span>
      {unread > 0 && (
        <button type="button" onClick={readAll} className="text-xs font-semibold text-muted transition-colors hover:text-text mobile:-my-2 mobile:py-2 mobile:text-[13px]">
          {t("notifications.readAll")}
        </button>
      )}
    </div>
  );
  const panel = (
    <>
      {failed && <ErrorBanner className="m-2" message={(failed.error as Error).message} onRetry={() => void failed.refetch()} />}
      {loading && <p className="px-3 py-6 text-center text-sm text-muted">{t("notifications.loading")}</p>}
      {!loading && !failed && entries.length === 0 && (
        <p className="px-3 py-8 text-center text-sm leading-relaxed text-muted">{t(account ? "notifications.empty" : "notifications.emptyEpisodes")}</p>
      )}
      {entries.map((entry) => entry.kind === "site" ? (
        <NotificationRow
          key={`site-${entry.item.id}`}
          item={entry.item}
          onOpen={() => {
            if (!entry.item.read) site.markRead([entry.item.id]);
            setOpen(false);
            if (account) void openNotification(account.source.id, entry.item);
          }}
        />
      ) : (
        <EpisodeNoticeRow
          key={`episode-${entry.item.id}`}
          item={entry.item}
          onOpen={() => {
            const notice = entry.item;
            if (!notice.read) episodes.markRead([notice.id]);
            setOpen(false);
            void navigate({ to: "/watch/$sourceId/$animeId/$groupId/$episodeId", params: { sourceId: notice.sourceId, animeId: notice.animeId, groupId: notice.groupId, episodeId: notice.episodeId } });
          }}
        />
      ))}
    </>
  );

  return (
    <div className={cn("relative flex shrink-0 items-center", className)}>
      <button
        type="button"
        onClick={toggle}
        aria-label={unread > 0 ? t("notifications.titleUnread", { count: unread }) : t("notifications.title")}
        aria-expanded={open}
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

      {isMobile ? (
        <BottomSheet open={open} onClose={() => setOpen(false)} title={header}>{panel}</BottomSheet>
      ) : (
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
                <div className="px-4 pb-2 pt-3.5 text-sm font-bold text-text">{header}</div>
                <div className="max-h-[min(68vh,560px)] overflow-y-auto px-1.5 pb-1.5">{panel}</div>
              </motion.div>
            </>
          )}
        </AnimatePresence>
      )}
    </div>
  );
}

function NotificationRow({ item, onOpen }: { item: SourceNotification; onOpen: () => void }) {
  const { t, i18n } = useTranslation();
  const Icon = KIND_ICONS[item.kind];
  return (
    <button type="button" onClick={onOpen} className="flex w-full items-start gap-3 rounded-xl px-2.5 py-2.5 text-left transition-colors hover:bg-text/6 active:bg-text/8 mobile:px-3 mobile:py-3">
      <span className={cn("mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-text/[.07]", item.read ? "text-muted" : "text-text")}>
        <Icon className="h-4 w-4" strokeWidth={2} />
      </span>
      <span className="min-w-0 flex-1">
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
          ? <img src={item.posterUrl} alt="" loading="lazy" onError={() => setPosterFailed(true)} className={cn("h-full w-full object-cover", item.read && "opacity-60")} />
          : <Clapperboard className="h-4 w-4" strokeWidth={2} />}
      </span>
      <span className="min-w-0 flex-1">
        <span className={cn("line-clamp-2 text-sm text-text", item.read ? "font-medium" : "font-semibold")}>{item.title}</span>
        <span className="mt-0.5 line-clamp-2 text-[13px] leading-snug text-muted">{noticeText(item)}</span>
        <span className="mt-1 block text-xs text-muted">{formatWhen(item.createdAt, i18n.language)}</span>
      </span>
      {!item.read && <span role="img" aria-label={t("notifications.unread")} className="mt-2 h-2 w-2 shrink-0 rounded-full bg-accent" />}
    </button>
  );
}

/** The time for today's, the date for the rest. */
function formatWhen(at: number, language: string): string {
  const date = new Date(at);
  const now = new Date();
  if (date.toDateString() === now.toDateString()) return formatDate(date, language, { hour: "2-digit", minute: "2-digit" });
  return formatDate(date, language, { day: "numeric", month: "short", ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }) });
}
