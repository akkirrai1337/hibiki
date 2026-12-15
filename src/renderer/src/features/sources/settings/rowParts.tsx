// What the source settings rows share: the source's own text, the row header, an error's message.
import { useTranslation } from "react-i18next";
import type { SourceSetting } from "@shared/types";

/**
 * A source's own wording, in the app's language when the source offers it.
 *
 * Sources write their settings rows in one language; the app is translated into several, and a
 * Russian screen with two English rows in the middle of it reads as broken. A source can supply
 * per-language wording, and anything it has not translated falls back to what it wrote.
 */
export function useSourceText(row: SourceSetting): { title: string; description: string | null } {
  const { i18n } = useTranslation();
  const language = i18n.language.split("-")[0];
  return {
    title: row.titleI18n?.[language] ?? row.title,
    description: row.descriptionI18n?.[language] ?? row.description ?? null,
  };
}

export function RowHeader({ row }: { row: SourceSetting }) {
  const { title, description } = useSourceText(row);
  return (
    <div className="min-w-0 flex-1">
      <p className="text-sm font-semibold text-text">{title}</p>
      {description && <p className="mt-0.5 text-xs text-muted">{description}</p>}
    </div>
  );
}

export function messageOf(failure: unknown): string {
  const raw = failure instanceof Error ? failure.message : String(failure);
  // Electron wraps a main-process throw as "Error invoking remote method '...': Error: <message>".
  return raw.replace(/^Error invoking remote method '[^']*':\s*/, "").replace(/^Error:\s*/, "");
}
