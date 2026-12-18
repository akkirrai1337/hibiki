// Phone only: what the bottom bar holds and in which order. The bar itself is on screen under this and follows at once.
import { useTranslation } from "react-i18next";
import { Reorder, useDragControls } from "motion/react";
import { GripVertical, Minus, Plus, RotateCcw } from "lucide-react";
import { cn } from "@/lib/cn";
import { canRemoveTab, DEFAULT_MOBILE_TABS, MAX_MOBILE_TABS, MIN_MOBILE_TABS, MOBILE_TABS, useMobileTabs, type MobileTabPath } from "@/lib/mobileTabs";
import { useUiStore } from "@/stores/uiStore";
import { SettingsGroup, SettingsToggleRow } from "./primitives";
import { IconTile } from "./tone";

const HEADING = "mb-2.5 ml-0.5 text-[13px] font-semibold text-text";
const ROW = "flex items-center gap-3 border-border px-3 py-2";
/** The whole 40px takes the tap; the disc in it is what says "button". */
const ROUND = "group flex h-10 w-10 shrink-0 items-center justify-center disabled:opacity-25";
const DISC = "flex h-8 w-8 items-center justify-center rounded-full transition-transform group-active:scale-90";

export function NavBarSection() {
  const { t } = useTranslation();
  const tabs = useMobileTabs();
  const setTabs = useUiStore((s) => s.setMobileTabs);
  const iconsOnly = useUiStore((s) => s.mobileTabIconsOnly);
  const setIconsOnly = useUiStore((s) => s.setMobileTabIconsOnly);
  const others = (Object.keys(MOBILE_TABS) as MobileTabPath[]).filter((path) => !tabs.includes(path));
  const full = tabs.length >= MAX_MOBILE_TABS;
  const isDefault = !iconsOnly && tabs.join() === DEFAULT_MOBILE_TABS.join();

  return (
    <div className="space-y-6">
      <p className="text-[13px] leading-relaxed text-muted">{t("settings.navBar.hint", { min: MIN_MOBILE_TABS, max: MAX_MOBILE_TABS })}</p>
      <SettingsGroup>
        <SettingsToggleRow title={t("settings.navBar.iconsOnly")} hint={t("settings.navBar.iconsOnlyHint")} checked={iconsOnly} onChange={setIconsOnly} />
      </SettingsGroup>
      <section>
        <h3 className={HEADING}>{t("settings.navBar.shown")}</h3>
        <Reorder.Group axis="y" values={[...tabs]} onReorder={setTabs} className="overflow-hidden rounded-2xl border border-border bg-text/3">
          {tabs.map((path) => (
            <ShownTab key={path} path={path} removable={canRemoveTab(tabs, path)} onRemove={() => setTabs(tabs.filter((tab) => tab !== path))} />
          ))}
        </Reorder.Group>
      </section>
      <section>
        <h3 className={HEADING}>{t("settings.navBar.available")}</h3>
        {full && <p className="-mt-1.5 mb-2.5 ml-0.5 text-xs leading-relaxed text-muted">{t("settings.navBar.full")}</p>}
        <div className="overflow-hidden rounded-2xl border border-border bg-text/3">
          {others.map((path, index) => (
            <div key={path} className={cn(ROW, index > 0 && "border-t")}>
              <TabName path={path} />
              <button type="button" disabled={full} onClick={() => setTabs([...tabs, path])} aria-label={`${t("settings.navBar.add")}: ${t(MOBILE_TABS[path].labelKey)}`} className={ROUND}>
                <span className={cn(DISC, "bg-emerald-500/18 text-emerald-600 dark:text-emerald-400")}><Plus className="h-[18px] w-[18px]" strokeWidth={2.5} /></span>
              </button>
            </div>
          ))}
        </div>
      </section>
      <button type="button" disabled={isDefault} onClick={() => { setTabs(null); setIconsOnly(false); }} className="flex h-11 w-full items-center justify-center gap-2 rounded-full bg-text/6 text-sm font-semibold text-text/85 active:bg-text/10 disabled:opacity-40">
        <RotateCcw className="h-4 w-4" strokeWidth={2} />
        {t("settings.navBar.reset")}
      </button>
    </div>
  );
}

/** Dragged by its handle only, so a finger anywhere else on the row still scrolls the page. */
function ShownTab({ path, removable, onRemove }: { path: MobileTabPath; removable: boolean; onRemove: () => void }) {
  const { t } = useTranslation();
  const controls = useDragControls();
  const name = t(MOBILE_TABS[path].labelKey);
  return (
    <Reorder.Item value={path} dragListener={false} dragControls={controls} className={cn(ROW, "relative select-none border-t first:border-t-0")} whileDrag={{ backgroundColor: "rgb(var(--color-surface))" }}>
      <TabName path={path} />
      <button type="button" disabled={!removable} onClick={onRemove} aria-label={`${t("settings.navBar.remove")}: ${name}`} className={ROUND}>
        <span className={cn(DISC, "bg-rose-500/18 text-rose-500")}><Minus className="h-[18px] w-[18px]" strokeWidth={2.5} /></span>
      </button>
      <span data-drag-handle={path} aria-hidden onPointerDown={(event) => controls.start(event)} className="-ml-1.5 flex h-10 w-10 shrink-0 touch-none items-center justify-center text-muted">
        <GripVertical className="h-5 w-5" strokeWidth={2} />
      </span>
    </Reorder.Item>
  );
}

function TabName({ path }: { path: MobileTabPath }) {
  const { t } = useTranslation();
  const { icon: Icon, labelKey } = MOBILE_TABS[path];
  return <>
    <IconTile size="md"><Icon className="h-[18px] w-[18px]" strokeWidth={2} /></IconTile>
    <span className="min-w-0 flex-1 truncate text-[15px] font-medium text-text">{t(labelKey)}</span>
  </>;
}
