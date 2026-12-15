import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { AnimatePresence, motion } from "motion/react";
import { Bell, BellOff } from "lucide-react";
import { cn } from "@/lib/cn";
import { hibiki } from "@/lib/hibiki";
import { log } from "@/lib/log";
import { useNewEpisodesPrefs } from "@/lib/newEpisodes";
import { useNotifyingAccount } from "@/lib/siteNotifications";
import { Modal } from "./Modal";

/**
 * New-episode notices for this title: the phone's own (core/newEpisodes), on by themselves for an ongoing
 * in "Watching", and, signed in to a source whose site sends them, the site's about the dub picked on the
 * page. One bell for both: it is on when either is, and switches them together. Shown where the title can
 * still have new episodes - or where it was switched on by hand.
 */
export function NewEpisodesBell({ sourceId, animeId, groupId, ongoing, inWatching, variant }: { sourceId: string; animeId: string; groupId: string | null; ongoing: boolean; inWatching: boolean; variant: "floating" | "glass" }) {
  const { t } = useTranslation();
  const enabled = useNewEpisodesPrefs((s) => s.enabled);
  const batteryHintSeen = useNewEpisodesPrefs((s) => s.batteryHintSeen);
  const setBatteryHintSeen = useNewEpisodesPrefs((s) => s.setBatteryHintSeen);
  const [batteryHint, setBatteryHint] = useState(false);
  const api = hibiki.newEpisodes;
  const bellQuery = useQuery({
    queryKey: ["episodeBell", sourceId, animeId],
    queryFn: () => api!.getBell(sourceId, animeId),
    enabled: !!api?.notify,
  });
  const account = useNotifyingAccount();
  const onSite = account?.source.id === sourceId;
  const followed = useQuery({
    queryKey: ["episodeSubscription", sourceId, animeId, account?.accountId],
    queryFn: () => hibiki.sources.subscription.get(sourceId, animeId),
    enabled: onSite,
  });
  const bell = api?.notify && enabled ? bellQuery.data : undefined;
  const site = onSite ? followed.data : undefined;
  const byHand = bell === "on" || (site?.groupIds.length ?? 0) > 0;
  const on = byHand || (bell === "auto" && ongoing && inWatching);
  const toggle = useMutation({
    mutationFn: async () => {
      if (!on) await api?.ensurePermission?.();
      if (bell) await api!.setBell(sourceId, animeId, on ? "off" : "on");
      if (site && (on ? site.groupIds.length > 0 : groupId !== null)) await hibiki.sources.subscription.set(sourceId, animeId, on ? null : groupId);
      // Once, on the first bell switched on: phones' battery savers may hold notices back.
      if (!on && !batteryHintSeen && api?.batteryUnrestricted && !(await api.batteryUnrestricted().catch(() => true))) setBatteryHint(true);
    },
    onError: (error) => log.warn("episodes", "the bell was not switched:", error),
    // Asked again either way, so the bell shows what is really on.
    onSettled: () => Promise.all([bell && bellQuery.refetch(), onSite && followed.refetch()]),
  });
  if (!bell && !site) return null;
  if (!ongoing && !byHand) return null;
  // With only the site to ask there is nothing to follow until the dubs are known.
  if (!bell && !on && groupId === null) return null;
  const closeBatteryHint = (openSettings: boolean) => {
    setBatteryHint(false);
    setBatteryHintSeen();
    if (openSettings) void api?.openBatterySettings?.();
  };
  return (<>
    <AnimatePresence>
      {batteryHint && (
        <Modal onDismiss={() => closeBatteryHint(false)}>
          <h2 className="text-base font-bold text-text">{t("newEpisodes.battery.title")}</h2>
          <p className="mt-1.5 text-sm leading-relaxed text-muted">{t("newEpisodes.battery.hint")}</p>
          <div className="mt-5 flex justify-end gap-2">
            <button type="button" onClick={() => closeBatteryHint(false)} className="rounded-lg px-3.5 py-2 text-sm font-semibold text-muted transition-colors hover:bg-text/[.06]">{t("newEpisodes.battery.later")}</button>
            <button type="button" onClick={() => closeBatteryHint(true)} className="rounded-lg bg-text px-3.5 py-2 text-sm font-bold text-bg transition-opacity hover:opacity-90">{t("newEpisodes.battery.open")}</button>
          </div>
        </Modal>
      )}
    </AnimatePresence>
    <motion.button
      type="button"
      onClick={() => toggle.mutate()}
      disabled={toggle.isPending}
      title={variant === "glass" ? t(on ? "newEpisodes.bellOff" : "newEpisodes.bellOn") : undefined}
      aria-label={t(on ? "newEpisodes.bellOff" : "newEpisodes.bellOn")}
      aria-pressed={on}
      initial={{ opacity: 0, scale: 0.85 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ duration: 0.2, ease: "easeOut" }}
      className={cn(
        "flex items-center justify-center rounded-full backdrop-blur-md disabled:opacity-70",
        variant === "floating" && "pointer-events-auto h-10 w-10 bg-black/60 text-white ring-1 ring-white/10 active:bg-black/80",
        variant === "glass" && "h-12 w-12 border transition-colors",
        variant === "glass" && (on ? "border-accent/40 bg-accent/20 text-accent-text" : "border-text/15 bg-text/[.07] text-text/85 hover:bg-text/[.14] hover:text-text"),
      )}
    >
      {on ? <Bell className="h-[18px] w-[18px] fill-current" strokeWidth={2} /> : <BellOff className="h-[18px] w-[18px]" strokeWidth={2} />}
    </motion.button>
  </>);
}
