import { useRef, useState } from "react";
import * as Select from "@radix-ui/react-select";
import { Check, ChevronDown, Languages } from "lucide-react";
import { cn } from "@/lib/cn";
import { useBackHandler } from "@/lib/mobile";
import { usePopoverTheme } from "@/lib/usePopoverTheme";

export function LanguageSelect<T extends string>({ label, value, options, onChange, id, className }: {
  label: string;
  value: T;
  options: readonly { value: T; label: string; lang?: string }[];
  onChange: (value: T) => void;
  id?: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  useBackHandler(open, () => setOpen(false));
  const popoverTheme = usePopoverTheme();
  // A finger on the button of an open list: the list closes as "pressed outside" during that very tap,
  // whose click then reached the button and opened it again. That one click is let go.
  const triggerRef = useRef<HTMLButtonElement>(null);
  const closedByTap = useRef(false);

  return (
    <Select.Root
      value={value}
      open={open}
      onOpenChange={setOpen}
      onValueChange={(value) => {
        const option = options.find((option) => option.value === value);
        if (option) onChange(option.value);
      }}
    >
      <Select.Trigger
        ref={triggerRef}
        id={id}
        onClick={(event) => {
          if (closedByTap.current) event.preventDefault();
          closedByTap.current = false;
        }}
        aria-label={label}
        className={cn(
          "flex h-11 w-full min-w-0 items-center gap-2.5 rounded-xl border border-border bg-app-surface px-3.5 text-left text-sm font-semibold text-text outline-hidden transition-colors hover:border-text/25 focus-visible:border-accent data-[state=open]:border-accent/60",
          className,
        )}
      >
        <Languages aria-hidden className="h-4 w-4 shrink-0 text-muted" />
        <span className="min-w-0 flex-1 truncate"><Select.Value /></span>
        <Select.Icon asChild><ChevronDown className="h-4 w-4 shrink-0 text-muted" /></Select.Icon>
      </Select.Trigger>
      <Select.Portal>
        <Select.Content
          position="popper"
          align="start"
          sideOffset={6}
          collisionPadding={12}
          onPointerDownOutside={({ detail: { originalEvent } }) => {
            const button = triggerRef.current?.getBoundingClientRect();
            if (!button || originalEvent.pointerType === "mouse") return;
            const { clientX: x, clientY: y } = originalEvent;
            if (x < button.left || x > button.right || y < button.top || y > button.bottom) return;
            closedByTap.current = true;
            setTimeout(() => { closedByTap.current = false; });
          }}
          className="z-100 max-h-[min(19rem,var(--radix-select-content-available-height))] w-(--radix-select-trigger-width) min-w-[min(12rem,calc(100vw-1.5rem))] overflow-hidden rounded-xl border border-border bg-app-popover text-text shadow-xl"
          style={popoverTheme}
        >
          {/* A scrollbar, which Radix hides in favour of its arrow buttons: those appearing at the ends
              moved the list under the wheel. */}
          <Select.Viewport className="slim-scrollbar p-1">
            {options.map((option) => (
              <Select.Item
                key={option.value}
                value={option.value}
                className="flex cursor-default select-none items-center justify-between gap-2 rounded-lg px-3 py-2.5 text-sm outline-hidden data-highlighted:bg-text/8 data-[state=checked]:font-semibold"
              >
                <Select.ItemText><span lang={option.lang}>{option.label}</span></Select.ItemText>
                <Select.ItemIndicator><Check className="h-4 w-4 shrink-0 text-accent-text" /></Select.ItemIndicator>
              </Select.Item>
            ))}
          </Select.Viewport>
        </Select.Content>
      </Select.Portal>
    </Select.Root>
  );
}
