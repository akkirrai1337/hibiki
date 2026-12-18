import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import type { Locale } from "@/lib/i18n";

// Drawn here: Windows has no flag emoji and shows the country's two letters instead. 24x18, without the
// coats of arms, which are only a smudge at this size. A new language does not compile without its flag.
const FLAGS: Record<Locale, ReactNode> = {
  ru: <><path fill="#fff" d="M0 0h24v6H0z" /><path fill="#1c57a5" d="M0 6h24v6H0z" /><path fill="#d52b1e" d="M0 12h24v6H0z" /></>,
  en: <>
    <path fill="#012169" d="M0 0h24v18H0z" />
    <path stroke="#fff" strokeWidth="3.6" d="m0 0 24 18M24 0 0 18" />
    <path stroke="#c8102e" strokeWidth="1.4" d="m0 0 24 18M24 0 0 18" />
    <path stroke="#fff" strokeWidth="6" d="M12 0v18M0 9h24" />
    <path stroke="#c8102e" strokeWidth="3.6" d="M12 0v18M0 9h24" />
  </>,
  uk: <><path fill="#0057b7" d="M0 0h24v9H0z" /><path fill="#ffd700" d="M0 9h24v9H0z" /></>,
  es: <><path fill="#aa151b" d="M0 0h24v18H0z" /><path fill="#f1bf00" d="M0 4.5h24v9H0z" /></>,
  pt: <>
    <path fill="#009739" d="M0 0h24v18H0z" />
    <path fill="#fedd00" d="M12 2.2 21.8 9 12 15.8 2.2 9z" />
    <circle cx="12" cy="9" r="3.9" fill="#012169" />
    <path stroke="#fff" strokeWidth=".9" fill="none" d="M8.3 8.1c2.7-.4 5.3.3 7.3 2.1" />
  </>,
  id: <><path fill="#ce1126" d="M0 0h24v9H0z" /><path fill="#fff" d="M0 9h24v9H0z" /></>,
  fr: <><path fill="#fff" d="M0 0h24v18H0z" /><path fill="#000091" d="M0 0h8v18H0z" /><path fill="#e1000f" d="M16 0h8v18h-8z" /></>,
};

/** The flag a language of the interface is recognised by; its name always stands beside it. */
export function LocaleFlag({ locale, className }: { locale: Locale; className?: string }) {
  return (
    <span aria-hidden="true" className={cn("relative block shrink-0 overflow-hidden rounded-[5px]", className)}>
      <svg viewBox="0 0 24 18" className="block h-full w-full" fill="none">{FLAGS[locale]}</svg>
      {/* An edge for the white stripes on a light page. */}
      <span className="absolute inset-0 rounded-[inherit] ring-1 ring-inset ring-text/15" />
    </span>
  );
}
