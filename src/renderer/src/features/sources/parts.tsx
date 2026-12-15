// Small pieces the sources page shares: its toolbar button and the centered empty/error message.
import { useTranslation } from "react-i18next";
import { TriangleAlert } from "lucide-react";

export function ToolbarButton({ onClick, label, children }: { onClick: () => void; label: string; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      aria-label={label}
      title={label}
      className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-muted transition-colors hover:bg-text/[.06] hover:text-text"
    >
      {children}
    </button>
  );
}

export function CenteredMessage({ text, detail, onRetry }: { text: string; detail?: string; onRetry?: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="flex min-h-[300px] flex-col items-center justify-center gap-3 text-center">
      {onRetry && <TriangleAlert className="h-6 w-6 text-muted/70" strokeWidth={1.5} />}
      <p className="max-w-sm select-text text-sm text-muted">{text}</p>
      {detail && <p className="max-w-sm select-text text-xs text-muted/70">{detail}</p>}
      {onRetry && (
        <button onClick={onRetry} className="mt-1 rounded-lg border border-border px-3.5 py-1.5 text-xs font-semibold text-text/80 transition-colors hover:bg-text/[.06]">
          {t("sources.repositoryRetry")}
        </button>
      )}
    </div>
  );
}
