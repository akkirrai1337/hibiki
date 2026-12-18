import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ArrowUpDown, Check, type LucideIcon } from "lucide-react";
import { usePopoverTheme } from "@/lib/usePopoverTheme";
import { BottomSheet, SheetOption } from "@/components/BottomSheet";
import { cn } from "@/lib/cn";
import { isMobile, useBackHandler } from "@/lib/mobile";

export interface CatalogModeOption<T extends string> {
  value: T;
  label: string;
  icon?: LucideIcon;
}

/** A small dropdown for picking one of several modes (sort orders: the catalog's, the comments'). */
export function CatalogModeMenu<T extends string>({
  value,
  options,
  onChange,
  label,
  besideTitle = false,
  iconOnPhone = false,
}: {
  value: T;
  options: CatalogModeOption<T>[];
  onChange: (value: T) => void;
  /** What is being picked, for screen readers: the button itself only shows the current choice. */
  label?: string;
  /** Right after a section's title: a smaller button, and on the phone, too, the choices open at it. */
  besideTitle?: boolean;
  /** The phone's button is the icon alone, where its row is short of room. */
  iconOnPhone?: boolean;
}) {
  const popoverTheme = usePopoverTheme();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const inSheet = isMobile && !besideTitle;
  useBackHandler(open && !inSheet, () => setOpen(false));

  // Closes on a press outside or Escape. There is deliberately no full-screen backdrop for this: it
  // would swallow the mouse wheel, and with the menu open the page behind it could not be scrolled.
  useEffect(() => {
    // The phone's sheet closes itself (scrim, Back, drag); this would close it on the tap that picks.
    if (!open || inSheet) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open, inSheet]);
  const selected = options.find((option) => option.value === value) ?? options[0];

  if (!selected) return null;

  // Phone: the same button, the choices in a sheet from the bottom edge.
  if (inSheet) {
    return (
      <>
        <button type="button" onClick={() => setOpen(true)} aria-label={label ? `${label}: ${selected.label}` : iconOnPhone ? selected.label : undefined} aria-expanded={open} className={cn("flex min-w-0 items-center gap-2 rounded-full bg-text/[.07] text-[13px] font-semibold text-text/85 active:bg-text/12", iconOnPhone ? "h-9 w-10 shrink-0 justify-center" : "h-10 px-3.5")}>
          <ArrowUpDown className="h-4 w-4 shrink-0" strokeWidth={2} />
          {!iconOnPhone && <span className="truncate">{selected.label}</span>}
        </button>
        <BottomSheet open={open} onClose={() => setOpen(false)}>
          {options.map((option) => (
            <SheetOption key={option.value} label={option.label} selected={option.value === value} onClick={() => { onChange(option.value); setOpen(false); }} />
          ))}
        </BottomSheet>
      </>
    );
  }

  return (
    <div ref={root} className="relative">
      <button
        type="button"
        onClick={() => setOpen((current) => !current)}
        aria-label={label && `${label}: ${selected.label}`}
        aria-expanded={open}
        className={cn(
          "flex items-center gap-2 bg-text/6 font-semibold text-text/80 transition-colors hover:bg-text/10",
          besideTitle ? "h-8 rounded-full px-3 text-[13px] mobile:h-9 mobile:bg-text/[.07] mobile:px-3.5" : "rounded-lg px-3.5 py-2 text-sm",
        )}
      >
        <ArrowUpDown className={besideTitle ? "h-3.5 w-3.5" : "h-4 w-4"} strokeWidth={2} />
        {selected.label}
      </button>
      <AnimatePresence>
        {open && (
          <>
            <motion.div
              initial={{ opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ type: "spring", stiffness: 500, damping: 45 }}
              className={cn(
                "absolute z-50 w-52 overflow-hidden rounded-xl border border-border bg-app-popover shadow-2xl",
                // On the phone held by its right edge: from the left one it would run off a narrow screen.
                besideTitle ? "left-0 top-full mt-2 mobile:left-auto mobile:right-0 mobile:rounded-2xl mobile:p-1" : "right-0 top-11",
              )}
              style={popoverTheme}
            >
              {options.map((option) => (
                <button
                  key={option.value}
                  onClick={() => {
                    onChange(option.value);
                    setOpen(false);
                  }}
                  className="flex w-full items-center gap-3 px-3.5 py-2.5 text-left text-sm text-text transition-colors hover:bg-text/6 mobile:min-h-12 mobile:rounded-xl mobile:text-[15px]"
                >
                  {option.icon && <option.icon className={cn("h-4 w-4 shrink-0 mobile:h-[18px] mobile:w-[18px]", option.value === value ? "text-accent-text" : "text-muted")} strokeWidth={2} />}
                  <span className="min-w-0 flex-1">{option.label}</span>
                  {option.value === value && <Check className="h-4 w-4 text-accent-text" strokeWidth={2.5} />}
                </button>
              ))}
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </div>
  );
}
