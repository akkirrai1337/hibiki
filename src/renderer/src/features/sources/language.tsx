// The sources page's language filter: the popover, its rows, and how a language is named.
import { motion } from "motion/react";
import { Switch } from "@/components/Switch";

/**
 * A language tag as people read it: its own name and the English one. The platform knows the names of
 * every real language, so there is no list here to keep in step with the repositories; a tag it does
 * not know is shown as the tag.
 */
const labels = new Map<string, { native: string; english: string }>();
export function languageLabel(lang: string) {
  const cached = labels.get(lang);
  if (cached) return cached;
  const label = resolveLanguage(lang);
  if (labels.size < 512) labels.set(lang, label);
  return label;
}

function resolveLanguage(lang: string): { native: string; english: string } {
  const tag = lang.replace("_", "-");
  try {
    const native = new Intl.DisplayNames([tag], { type: "language" }).of(tag);
    const english = new Intl.DisplayNames(["en"], { type: "language" }).of(tag);
    if (native && english && native.toLowerCase() !== tag.toLowerCase()) {
      return { native: native.charAt(0).toLocaleUpperCase(tag) + native.slice(1), english };
    }
  } catch {
    // Not a language tag at all (a repository's own label): fall through to the tag itself.
  }
  return { native: lang.toUpperCase(), english: lang.toUpperCase() };
}

export function LanguageFilterPopover({
  languages,
  selected,
  onToggle,
  onClose,
}: {
  languages: string[];
  selected: Set<string>;
  onToggle: (lang: string) => void;
  onClose: () => void;
}) {
  return (
    <>
      <div className="fixed inset-0 z-40" onClick={onClose} />
      {/* No `scale` - see LibraryButton in anime.$sourceId.$animeId.tsx for why. */}
      <motion.div
        initial={{ opacity: 0, y: -4 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: -4 }}
        transition={{ type: "spring", stiffness: 500, damping: 45 }}
        // No `py-1` here (unlike an earlier version) - it left a gap between the panel's own
        // rounded top/bottom edges and the first/last row's own hover highlight, which then
        // visibly stopped short of the border instead of reaching it. `overflow-hidden` + this
        // same `rounded-2xl` already clips each row's own corners correctly on their own, the same
        // pattern GroupDropdown's panel uses with no extra padding.
        className="absolute right-0 top-11 z-50 w-64 overflow-hidden rounded-2xl border border-border bg-surface shadow-2xl"
      >
        <LanguageRows languages={languages} selected={selected} onToggle={onToggle} />
      </motion.div>
    </>
  );
}

/** The language switches, in the desktop dropdown and the phone's sheet alike. */
export function LanguageRows({ languages, selected, onToggle }: { languages: string[]; selected: Set<string>; onToggle: (lang: string) => void }) {
  return (
    <>
        {languages.length === 0 ? (
          <p className="px-3 py-2 text-sm text-muted">—</p>
        ) : (
          languages.map((lang) => {
            const label = languageLabel(lang);
            const checked = selected.has(lang);
            return (
              // A `<div>`, not a `<button>` - it wraps the shared Switch, which is its own real
              // `<button>`; nesting one inside the other is invalid HTML. The whole row still
              // toggles on click (onClick here), with the switch's own click stopped from also
              // bubbling up to this same handler - without that, clicking directly on the switch
              // would fire onToggle twice (once from the switch's own onChange, once more from
              // this row catching the bubbled event) and net out to no visible change at all.
              <div
                key={lang}
                onClick={() => onToggle(lang)}
                className="flex w-full cursor-default items-center justify-between px-3 py-2 text-left transition-colors hover:bg-text/[.06]"
              >
                <span>
                  <span className="block text-sm font-medium text-text">{label.native}</span>
                  <span className="block text-xs text-muted">{label.english}</span>
                </span>
                <span onClick={(e) => e.stopPropagation()}>
                  <Switch checked={checked} onChange={() => onToggle(lang)} />
                </span>
              </div>
            );
          })
        )}
    </>
  );
}

/** The short code shown next to a version: the tag in capitals, with Ukrainian as UA (the country people know it by). */
export function languageBadge(lang: string): string {
  return lang.toLowerCase() === "uk" ? "UA" : lang.toUpperCase();
}
