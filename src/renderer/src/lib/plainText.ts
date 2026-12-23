/**
 * A tracker's description is HTML: AniList and MyAnimeList both send tags like `<br>` and `<b>`.
 * The app draws descriptions as plain text, so the markup is flattened here - line breaks kept,
 * entities decoded, everything else dropped.
 */
export function htmlToPlainText(html: string): string {
  // Block endings become line breaks before the markup is stripped, so paragraphs stay apart.
  const withBreaks = html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|h[1-6])>/gi, "\n\n");
  const parsed = new DOMParser().parseFromString(withBreaks, "text/html");
  return (parsed.body.textContent ?? "").replace(/\n{3,}/g, "\n\n").trim();
}
