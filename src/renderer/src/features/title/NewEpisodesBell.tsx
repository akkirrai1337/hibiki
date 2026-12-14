import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { AnimatePresence, motion } from "motion/react";
import { Bell, BellOff } from "lucide-react";
import { hibiki } from "@/lib/hibiki";
import { useNewEpisodesPrefs } from "@/lib/newEpisodes";
import { Modal } from "./Modal";

/**
 * New-episode notices for this title (core/newEpisodes), on the phone: on by itself for an ongoing
 * in "Watching", and switched on or off here for any title. Shown where notices exist and the title
 * can still have new episodes - or where it was switched on by hand.
 */
export function NewEpisodesBell({ sourceId, animeId, ongoing, inWatching }: { sourceId: string; animeId: string; ongoing: boolean; inWatching: boolean }) {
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
  if (!api?.notify || !enabled || bellQuery.data === undefined) return null;
  const bell = bellQuery.data;
  const on = bell === "on" || (bell === "auto" && ongoing && inWatching);
  if (!ongoing && bell !== "on") return null;
  const toggle = async () => {
    if (!on) await api.ensurePermission?.();
    await api.setBell(sourceId, animeId, on ? "off" : "on");
    void bellQuery.refetch();
    // Once, on the first bell switched on: phones' battery savers may hold notices back.
    if (!on && !batteryHintSeen && api.batteryUnrestricted && !(await api.batteryUnrestricted().catch(() => true))) setBatteryHint(true);
  };
  const closeBatteryHint = (openSettings: boolean) => {
    setBatteryHint(false);
    setBatteryHintSeen();
    if (openSettings) void api.openBatterySettings?.();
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
      onClick={() => void toggle()}
      aria-label={t(on ? "newEpisodes.bellOff" : "newEpisodes.bellOn")}
      aria-pressed={on}
      initial={{ opacity: 0, scale: 0.85 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ duration: 0.2, ease: "easeOut" }}
      className="pointer-events-auto flex h-10 w-10 items-center justify-center rounded-full bg-black/60 text-white ring-1 ring-white/10 backdrop-blur-md active:bg-black/80"
    >
      {on ? <Bell className="h-[18px] w-[18px] fill-current" strokeWidth={2} /> : <BellOff className="h-[18px] w-[18px]" strokeWidth={2} />}
    </motion.button>
  </>);
}
