import { expect, it } from "vitest";
import { formatDate } from "./dateFormat";

it("formats exactly as toLocaleDateString and toLocaleTimeString do, reusing one formatter", () => {
  const at = Date.UTC(2026, 9, 26, 13, 5);
  for (const locale of ["ru", "en", undefined]) {
    expect(formatDate(at, locale, { day: "numeric", month: "short" })).toBe(new Date(at).toLocaleDateString(locale, { day: "numeric", month: "short" }));
    expect(formatDate(new Date(at), locale, { day: "numeric", month: "short", year: "numeric" })).toBe(new Date(at).toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric" }));
    expect(formatDate(at, locale, { hour: "2-digit", minute: "2-digit" })).toBe(new Date(at).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" }));
  }
});
