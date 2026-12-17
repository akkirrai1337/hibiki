import { useState } from "react";
import { useTranslation } from "react-i18next";
import { AnimatePresence, motion } from "motion/react";
import { Bell, Clapperboard, MessageSquare, Star } from "lucide-react";
import type { SourceNotification } from "@shared/types";
import { BottomSheet } from "@/components/BottomSheet";
import { ErrorBanner } from "@/components/ErrorBanner";
import { cn } from "@/lib/cn";
import { hibiki } from "@/lib/hibiki";
import { isMobile } from "@/lib/mobile";
import { useOpenNotification, useSiteNotifications } from "@/lib/siteNotifications";
import { formatDate } from "@/lib/dateFormat";

const KIND_ICONS: Record<SourceNotification["kind"], typeof Bell> = { episode: Clapperboard, comment: MessageSquare, review: Star };

/**
 * The bell of a source account's notices: in the desktop title bar, and over the top of the phone's home
 * page. Only there while someone is signed in to a source whose site has any.
 */
export function NotificationsButton({ variant, className }: { variant: "titlebar" | "floating"; className?: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const { account, list, items, unread, markRead } = useSiteNotifications();
  const openNotification = useOpenNotification();
  if (!account) return null;

  const toggle = () => {
    // The system asks once, and here it is clear what for.
    if (!open) void hibiki.newEpisodes?.ensurePermission?.().catch(() => undefined);
    setOpen(!open);
  };
  const header = (
    <div className="flex items-center justify-between gap-3">
      <span>{t("notifications.title")}</span>
      {unread > 0 && (
        <button type="button" onClick={() => markRead(items.filter((item) => !item.read).map((item) => item.id))} className="text-xs font-semibold text-muted transition-colors hover:text-text mobile:-my-2 mobile:py-2 mobile:text-[13px]">
          {t("notifications.readAll")}
        </button>
      )}
    </div>
  );
  const panel = (
    <>
      {list.isError && <ErrorBanner className="m-2" message={(list.error as Error).message} onRetry={() => void list.refetch()} />}
      {list.isPending && <p className="px-3 py-6 text-center text-sm text-muted">{t("notifications.loading")}</p>}
      {list.isSuccess && items.length === 0 && <p className="px-3 py-8 text-center text-sm leading-relaxed text-muted">{t("notifications.empty")}</p>}
      {items.map((item) => (
        <NotificationRow
          key={item.id}
          item={item}
          onOpen={() => {
            if (!item.read) markRead([item.id]);
            setOpen(false);
            void openNotification(account.source.id, item);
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
    <button type="button" onClick={onOpen} className="flex w-full items-start gap-3 rounded-xl px-2.5 py-2.5 text-left transition-colors hover:bg-text/[.06] active:bg-text/[.08] mobile:px-3 mobile:py-3">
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

/** The time for today's, the date for the rest. */
function formatWhen(at: number, language: string): string {
  const date = new Date(at);
  const now = new Date();
  if (date.toDateString() === now.toDateString()) return formatDate(date, language, { hour: "2-digit", minute: "2-digit" });
  return formatDate(date, language, { day: "numeric", month: "short", ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }) });
}
