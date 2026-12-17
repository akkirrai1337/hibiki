import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence } from "motion/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { ArrowRight, Check, Loader2, Radio, Search, Shuffle } from "lucide-react";
import type { AnimeTitle, LegacySource, MigrationReport, MigrationTitle } from "@shared/types";
import { Modal } from "@/components/Modal";
import { DialogTitle } from "@/components/dialogParts";
import { SelectDropdown } from "@/components/SelectDropdown";
import { hibiki } from "@/lib/hibiki";
import { cn } from "@/lib/cn";

// Moving titles off the old JS sources (core/api/sourceMigration.ts). While any of them still holds
// library entries, progress, ratings or downloads, this window comes up once per launch: pick the
// source to move to (the same site is suggested), check what was found for each title, confirm.
// A title left without a counterpart stays on the old source.

const LEGACY_KEY = ["legacySources"];
/** Titles looked for at the same time: each is a few requests to the new source. */
const FIND_CONCURRENCY = 2;

/** Mounted once at the root. */
export function SourceMigrationPrompt() {
  const legacy = useQuery({ queryKey: LEGACY_KEY, queryFn: () => hibiki.sources.migration.legacySources(), staleTime: Infinity });
  const [dismissed, setDismissed] = useState(false);
  const open = !dismissed && (legacy.data?.length ?? 0) > 0;
  return <AnimatePresence>{open && <MigrationDialog sources={legacy.data!} onClose={() => setDismissed(true)} />}</AnimatePresence>;
}

function nameOf(anime: AnimeTitle): string {
  return anime.russianName || anime.englishName || anime.originalName || anime.id;
}

function SourceIcon({ url, className }: { url: string | null | undefined; className?: string }) {
  return url ? <img src={url} alt="" className={cn("h-full w-full object-cover", className)} /> : <Radio className="h-3 w-3 text-muted" strokeWidth={2} />;
}

type Row = MigrationTitle & {
  state: "finding" | "found" | "probable" | "missing" | "error";
  /** The chosen counterpart; null = not moved. */
  target: AnimeTitle | null;
  candidates: AnimeTitle[];
};

function MigrationDialog({ sources, onClose }: { sources: LegacySource[]; onClose: () => void }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const source = sources[0];
  const [targetId, setTargetId] = useState(source.suggested ?? source.targets[0]?.id ?? "");
  const [step, setStep] = useState<"pick" | "match" | "done">("pick");
  const [rows, setRows] = useState<Row[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<MigrationReport | null>(null);
  // The new source's id once installed: an APK listing's id is the installed source's too.
  const target = source.targets.find((item) => item.id === targetId);
  const cancelled = useRef(false);
  useEffect(() => {
    cancelled.current = false;
    return () => void (cancelled.current = true);
  }, []);

  const options = useMemo(() => source.targets.map((item) => ({
    id: item.id,
    label: item.name,
    icon: <SourceIcon url={item.iconUrl} />,
    badge: item.installed ? undefined : t("migration.notInstalled"),
  })), [source.targets, t]);

  const update = (animeId: string, patch: Partial<Row>) => setRows((current) => current.map((row) => (row.animeId === animeId ? { ...row, ...patch } : row)));

  async function start() {
    if (!target) return;
    setBusy(true);
    setError(null);
    try {
      if (!target.installed && target.extension) await hibiki.sources.install(target.extension, target.repositoryUrl ?? "");
      const titles = await hibiki.sources.migration.legacyTitles(source.id);
      setRows(titles.map((title) => ({ ...title, state: "finding", target: null, candidates: [] })));
      setStep("match");
      let next = 0;
      const worker = async () => {
        while (!cancelled.current && next < titles.length) {
          const title = titles[next++];
          try {
            const found = await hibiki.sources.migration.find(target.id, title.anime);
            update(title.animeId, { state: found.match ? (found.sure ? "found" : "probable") : "missing", target: found.match, candidates: found.candidates });
          } catch {
            update(title.animeId, { state: "error" });
          }
        }
      };
      await Promise.all(Array.from({ length: FIND_CONCURRENCY }, worker));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function apply() {
    const pairs = rows.filter((row) => row.target).map((row) => ({ animeId: row.animeId, target: row.target! }));
    setBusy(true);
    setError(null);
    try {
      setReport(await hibiki.sources.migration.apply(source.id, targetId, pairs));
      setStep("done");
      // Everything showing these titles, but not the list of old sources: emptied, it would close this
      // window before the report is read. "Done" refreshes it.
      await queryClient.invalidateQueries({ predicate: (query) => query.queryKey[0] !== LEGACY_KEY[0] });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const finding = rows.filter((row) => row.state === "finding").length;
  const chosen = rows.filter((row) => row.target).length;

  return (
    <Modal onDismiss={busy ? () => undefined : onClose} wide={step === "match"}>
      <DialogTitle icon={Shuffle} tone="accent">{t("migration.title")}</DialogTitle>

      {step === "pick" && (
        <>
          <p className="mt-3 text-sm leading-relaxed text-muted">{t("migration.hint", { count: source.titleCount, name: source.name })}</p>
          {sources.length > 1 && <p className="mt-1.5 text-xs text-muted">{t("migration.more", { count: sources.length - 1 })}</p>}
          <div className="mt-4 flex items-center gap-2.5 rounded-xl bg-text/4 px-3 py-2.5">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-text/6"><SourceIcon url={source.iconUrl} /></span>
            <span className="min-w-0 flex-1 truncate text-sm font-medium text-text">{source.name}</span>
            <ArrowRight className="h-4 w-4 shrink-0 text-muted" strokeWidth={2} />
          </div>
          <p className="mb-1.5 mt-3 text-xs font-semibold text-muted">{t("migration.to")}</p>
          {options.length > 0 ? (
            <SelectDropdown options={options} value={targetId} onChange={setTargetId} placeholder={t("migration.pickTarget")} disabled={busy} className="w-full" />
          ) : (
            <p className="text-sm text-muted">{t("migration.noTargets")}</p>
          )}
          {target && !target.installed && <p className="mt-1.5 text-xs text-muted">{t("migration.willInstall")}</p>}
          {error && <p className="mt-2 select-text text-xs text-rose-500">{error}</p>}
          <div className="mt-5 flex justify-end gap-2">
            <button type="button" onClick={onClose} disabled={busy} className="rounded-lg px-3.5 py-2 text-sm font-semibold text-muted transition-colors hover:bg-text/6">{t("migration.later")}</button>
            <button type="button" onClick={() => void start()} disabled={busy || !target} className="inline-flex items-center gap-1.5 rounded-lg bg-text px-3.5 py-2 text-sm font-bold text-bg transition-opacity hover:opacity-90 disabled:opacity-60">
              {busy && <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2.25} />}
              {t("migration.find")}
            </button>
          </div>
        </>
      )}

      {step === "match" && (
        <>
          <p className="mt-3 text-sm leading-relaxed text-muted">
            {finding > 0 ? t("migration.finding", { done: rows.length - finding, total: rows.length }) : t("migration.review")}
          </p>
          <div className="mt-4 max-h-[55vh] divide-y divide-text/6 overflow-y-auto rounded-xl border border-border bg-text/2.5">
            {rows.map((row) => <MatchRow key={row.animeId} row={row} targetId={targetId} onChange={(patch) => update(row.animeId, patch)} />)}
          </div>
          {error && <p className="mt-2 select-text text-xs text-rose-500">{error}</p>}
          <div className="mt-5 flex items-center justify-end gap-2">
            <p className="mr-auto text-xs text-muted">{t("migration.stays", { count: rows.length - chosen })}</p>
            <button type="button" onClick={onClose} disabled={busy} className="rounded-lg px-3.5 py-2 text-sm font-semibold text-muted transition-colors hover:bg-text/6">{t("migration.later")}</button>
            <button type="button" onClick={() => void apply()} disabled={busy || finding > 0 || chosen === 0} className="inline-flex items-center gap-1.5 rounded-lg bg-text px-3.5 py-2 text-sm font-bold text-bg transition-opacity hover:opacity-90 disabled:opacity-60">
              {busy && <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2.25} />}
              {t("migration.apply", { count: chosen })}
            </button>
          </div>
        </>
      )}

      {step === "done" && report && (
        <>
          <p className="mt-3 text-sm leading-relaxed text-text">{t("migration.moved", { count: report.moved })}</p>
          {report.episodesUnmatched > 0 && <p className="mt-1.5 text-xs leading-relaxed text-muted">{t("migration.episodesLeft", { count: report.episodesUnmatched })}</p>}
          {report.failed.length > 0 && <p className="mt-1.5 text-xs text-rose-500">{t("migration.failed", { count: report.failed.length })}</p>}
          <div className="mt-5 flex justify-end">
            <button
              type="button"
              // The next old source, if any, comes up in a fresh window.
              onClick={() => void queryClient.invalidateQueries({ queryKey: LEGACY_KEY }).then(onClose)}
              className="rounded-lg bg-text px-3.5 py-2 text-sm font-bold text-bg transition-opacity hover:opacity-90"
            >
              {sources.length > 1 ? t("migration.next") : t("migration.done")}
            </button>
          </div>
        </>
      )}
    </Modal>
  );
}

function Poster({ anime }: { anime: AnimeTitle | null }) {
  return (
    <span className="h-12 w-9 shrink-0 overflow-hidden rounded-md bg-text/6">
      {anime?.posterUrl && <img src={anime.posterUrl} alt="" className="h-full w-full object-cover" />}
    </span>
  );
}

function MatchRow({ row, targetId, onChange }: { row: Row; targetId: string; onChange: (patch: Partial<Row>) => void }) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const NONE = "\u0000none";

  async function search() {
    if (!query.trim()) return;
    setSearching(true);
    try {
      const results = await hibiki.sources.search(targetId, { query: query.trim() });
      onChange({ candidates: results.slice(0, 8), state: row.target ? row.state : "missing" });
    } finally {
      setSearching(false);
    }
  }

  const picks = [...(row.target && !row.candidates.some((c) => c.id === row.target!.id) ? [row.target] : []), ...row.candidates];
  const options = [
    ...picks.map((anime) => ({ id: anime.id, label: `${nameOf(anime)}${anime.year ? ` · ${anime.year}` : ""}` })),
    { id: NONE, label: t("migration.dontMove") },
  ];

  return (
    <div className="flex flex-col gap-2 px-3 py-2.5 sm:flex-row sm:items-center">
      <div className="flex min-w-0 flex-1 items-center gap-2.5">
        <Poster anime={row.anime} />
        <div className="min-w-0">
          <p className="truncate text-sm font-medium text-text">{nameOf(row.anime)}</p>
          <p className="text-xs text-muted">{[row.anime.year, row.category && t(`library.categories.${row.category}`, { defaultValue: row.category })].filter(Boolean).join(" · ")}</p>
        </div>
      </div>
      <ArrowRight className="hidden h-4 w-4 shrink-0 text-muted sm:block" strokeWidth={2} />
      <div className="flex min-w-0 flex-1 items-center gap-2.5">
        {row.state === "finding" ? (
          <span className="flex items-center gap-2 text-xs text-muted"><Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={2.25} />{t("migration.looking")}</span>
        ) : (
          <>
            <Poster anime={row.target} />
            <div className="min-w-0 flex-1 space-y-1.5">
              {row.state === "found" && row.target && <p className="flex items-center gap-1 text-[11px] font-semibold text-emerald-500"><Check className="h-3 w-3" strokeWidth={2.5} />{t("migration.matched")}</p>}
              {row.state === "probable" && row.target && <p className="text-[11px] font-semibold text-amber-500">{t("migration.probable")}</p>}
              {row.state !== "found" && !row.target && <p className="text-[11px] font-semibold text-amber-500">{t(row.state === "error" ? "migration.searchFailed" : "migration.notFound")}</p>}
              {picks.length > 0 && (
                <SelectDropdown
                  options={options}
                  value={row.target?.id ?? NONE}
                  onChange={(id) => onChange({ target: picks.find((anime) => anime.id === id) ?? null })}
                  placeholder={t("migration.dontMove")}
                  className="w-full"
                  floating
                />
              )}
              {!row.target && (
                <form onSubmit={(e) => { e.preventDefault(); void search(); }} className="flex items-center gap-1.5 rounded-lg bg-text/5 px-2">
                  {searching ? <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-muted" strokeWidth={2.25} /> : <Search className="h-3.5 w-3.5 shrink-0 text-muted" strokeWidth={2} />}
                  <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("migration.searchPlaceholder")} className="h-8 min-w-0 flex-1 bg-transparent text-xs text-text outline-none placeholder:text-muted" />
                </form>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
