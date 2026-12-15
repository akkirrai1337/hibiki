import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Pencil, Check } from "lucide-react";
import { StreakBadge, type StreakInfo } from "@/components/StreakBadge";

export function NameEditor({ name, onChange, streak, playStreakOnMount }: { name: string; onChange: (name: string | null) => void; streak: StreakInfo; playStreakOnMount: boolean }) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(name);

  const commit = () => {
    const trimmed = draft.trim();
    onChange(trimmed.length > 0 ? trimmed : null);
    setEditing(false);
  };

  if (editing) {
    return (
      <div className="flex items-center gap-2">
        <input
          autoFocus
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") commit(); if (e.key === "Escape") { setDraft(name); setEditing(false); } }}
          onBlur={commit}
          className="h-10 w-full max-w-xs rounded-lg bg-text/[.06] px-3 text-xl font-bold text-text outline-none ring-1 ring-accent/50"
        />
        <button onClick={commit} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-accent text-accent-fg"><Check className="h-4 w-4" strokeWidth={2.5} /></button>
      </div>
    );
  }
  return (
    <div className="flex items-center gap-2.5">
      <StreakBadge current={streak.current} best={streak.best} atRisk={streak.atRisk} playOnMount={playStreakOnMount} />
      <button onClick={() => { setDraft(name); setEditing(true); }} aria-label={t("profile.editName")} className="group flex min-w-0 items-center gap-2">
        <h1 className="select-text truncate text-2xl font-bold text-text">{name}</h1>
        <Pencil className="h-4 w-4 shrink-0 text-muted/70 opacity-0 transition-opacity group-hover:opacity-100 mobile:opacity-100" strokeWidth={2} />
      </button>
    </div>
  );
}
