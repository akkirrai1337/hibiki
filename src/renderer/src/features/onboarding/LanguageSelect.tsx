import { useState } from "react";
import * as Select from "@radix-ui/react-select";
import { Check, ChevronDown, ChevronUp, Languages } from "lucide-react";
import { cn } from "@/lib/cn";
import { useBackHandler } from "@/lib/mobile";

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
        id={id}
        aria-label={label}
        className={cn(
          "flex h-11 w-full min-w-0 items-center gap-2.5 rounded-xl border border-border bg-surface px-3.5 text-left text-sm font-semibold text-text outline-none transition-colors hover:border-text/25 focus-visible:border-accent data-[state=open]:border-accent/60",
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
          className="z-[100] max-h-[min(19rem,var(--radix-select-content-available-height))] w-[var(--radix-select-trigger-width)] min-w-[min(12rem,calc(100vw-1.5rem))] overflow-hidden rounded-xl border border-border bg-surface text-text shadow-xl"
        >
          <Select.ScrollUpButton className="flex justify-center py-1 text-muted"><ChevronUp className="h-4 w-4" /></Select.ScrollUpButton>
          <Select.Viewport className="p-1">
            {options.map((option) => (
              <Select.Item
                key={option.value}
                value={option.value}
                className="flex cursor-default select-none items-center justify-between gap-2 rounded-lg px-3 py-2.5 text-sm outline-none data-[highlighted]:bg-text/[.08] data-[state=checked]:font-semibold"
              >
                <Select.ItemText><span lang={option.lang}>{option.label}</span></Select.ItemText>
                <Select.ItemIndicator><Check className="h-4 w-4 shrink-0 text-accent-text" /></Select.ItemIndicator>
              </Select.Item>
            ))}
          </Select.Viewport>
          <Select.ScrollDownButton className="flex justify-center py-1 text-muted"><ChevronDown className="h-4 w-4" /></Select.ScrollDownButton>
        </Select.Content>
      </Select.Portal>
    </Select.Root>
  );
}
