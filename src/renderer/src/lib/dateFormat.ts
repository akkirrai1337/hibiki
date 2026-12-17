// Date#toLocaleDateString builds a new Intl.DateTimeFormat - locale data and all - on every call:
// about 0.75 ms each in the phone's WebView, 30 ms for the history page's 40 cards in one render.
// One formatter per locale and options, kept, formats the very same text.

const formatters = new Map<string, Intl.DateTimeFormat>();

/** The same text as `new Date(date).toLocaleDateString(locale, options)` (or toLocaleTimeString, given time fields). */
export function formatDate(date: Date | number, locale: string | undefined, options: Intl.DateTimeFormatOptions): string {
  const key = `${locale ?? ""}|${JSON.stringify(options)}`;
  let formatter = formatters.get(key);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(locale, options);
    formatters.set(key, formatter);
  }
  return formatter.format(date);
}

/**
 * The first date formatter of a process loads the locale's calendar data: 20-ish ms in the phone's
 * WebView, in the middle of whatever list rendered the first date (the history page). Made at idle
 * after start instead; the ones the lists use then take well under a millisecond.
 */
export function warmUpDateFormat(locale: string | undefined): void {
  formatDate(0, locale, { day: "numeric", month: "short" });
}
