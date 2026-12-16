import { useEffect, useState } from "react";
import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { AnimatePresence } from "motion/react";
import { ExternalLink, Heart, Link2, Loader2, Search, Trash2 } from "lucide-react";
import type { TrackerId, TrackerLink, TrackerMedia } from "@shared/types";
import { hibiki } from "@/lib/hibiki";
import { isMobile } from "@/lib/mobile";
import { TRACKING_KEY, isTracking } from "@/lib/tracking";
import { TRACKERS, TrackerMark, trackerName } from "@/lib/trackers";
import { BottomSheet } from "@/components/BottomSheet";
import { Modal } from "@/components/Modal";
import { cn } from "@/lib/cn";
import { TrackerEntryControls } from "@/components/TrackerEntryControls";

/**
 * Where this title stands on the trackers the person is signed in to, next to the rating: one chip
 * with the marks of the services it is linked to and the first one's status and progress, opening a
 * dialog with a section per service. Shown on every title while signed in somewhere - a button for
 * a sync that cannot run would only be noise.
 *
 * The links are made in the background (core/tracking) for anything in the library; opening the
 * dialog looks for any other title too, since it is where a title is put on a list. Each section
 * edits the entry (status, episodes, score - picking a status adds the title to that list), shows
 * what it was matched to, and picks another when the match was not sure enough to make, or was wrong.
 */
export function TrackerLinkButton({ sourceId, animeId, searchName, inLibrary }: { sourceId: string; animeId: string; searchName: string; inLibrary: boolean }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const accounts = useQueries({
    queries: TRACKERS.map((tracker) => ({ queryKey: [TRACKING_KEY, tracker.id, "account"], queryFn: () => hibiki.tracking.account(tracker.id) })),
  });
  const active = TRACKERS.filter((_, index) => isTracking(accounts[index].data)).map((tracker) => tracker.id);
  const userId = (tracker: TrackerId) => accounts[TRACKERS.findIndex((item) => item.id === tracker)].data!.user!.id;
  const links = useQueries({
    queries: active.map((tracker) => ({
      queryKey: [TRACKING_KEY, tracker, "link", sourceId, animeId, userId(tracker)],
      queryFn: () => hibiki.tracking.getLink(tracker, sourceId, animeId, open),
      staleTime: 30_000,
      refetchInterval: 15 * 60_000,
    })),
  });
  // Added to the library: the backend links it on the way (getLink matches a title in the library),
  // so ask again rather than keep the answer from before, when it was not in the library.
  useEffect(() => {
    if (inLibrary) void queryClient.invalidateQueries({ predicate: (query) => query.queryKey[0] === TRACKING_KEY && query.queryKey[2] === "link" && query.queryKey[3] === sourceId && query.queryKey[4] === animeId });
  }, [inLibrary, queryClient, sourceId, animeId]);

  const linked = active.map((tracker, index) => ({ tracker, link: links[index].data ?? null, searching: links[index].isFetching && !links[index].data }));
  const withLink = linked.filter((item): item is { tracker: TrackerId; link: TrackerLink; searching: boolean } => item.link !== null);

  const label = withLink[0] ? entryLabel(withLink[0].link, t) : t("tracking.link.chipUnlinked");
  useEffect(() => {
    if (open) void queryClient.invalidateQueries({ predicate: ({ queryKey: key }) =>
      key[0] === TRACKING_KEY && key[2] === "link" && key[3] === sourceId && key[4] === animeId });
  }, [open, queryClient, sourceId, animeId]);

  if (active.length === 0 || links.every((link) => link.isPending)) return null;
  const body = (
    <div className="space-y-5">
      {linked.map(({ tracker, link, searching }, index) => (
        <section key={tracker} className={cn(index > 0 && "border-t border-border pt-5")}>
          <div className="mb-3 flex items-center gap-2">
            <span className="flex h-6 w-6 items-center justify-center rounded-md bg-text/[.07] text-text"><TrackerMark tracker={tracker} className="h-3.5 w-3.5" /></span>
            <h3 className="text-sm font-bold text-text">{trackerName(tracker)}</h3>
            {accounts[TRACKERS.findIndex((item) => item.id === tracker)].data?.sync === false && (
              <span className="text-xs text-muted">· {t("tracking.link.syncOff")}</span>
            )}
          </div>
          <TrackerLinkPanel key={userId(tracker)} accountId={userId(tracker)} tracker={tracker} link={link} searching={searching} sourceId={sourceId} animeId={animeId} searchName={searchName} />
        </section>
      ))}
    </div>
  );

  return (
    <>
      <button
        onClick={() => setOpen(true)}
        className={cn(
          "inline-flex h-12 items-center gap-2 rounded-full border px-5 text-sm font-semibold backdrop-blur-md transition-colors",
          "mobile:h-9 mobile:gap-1.5 mobile:px-3 mobile:text-[13px]",
          withLink[0]?.link.entry
            ? "border-text/20 bg-text/[.08] text-text"
            : "border-text/15 bg-text/[.07] text-text/85 hover:bg-text/[.14] hover:text-text",
        )}
      >
        {withLink.length > 0 ? (
          <span className="flex items-center gap-1.5">
            {withLink.map(({ tracker }) => <TrackerMark key={tracker} tracker={tracker} className="h-4 w-4 shrink-0" />)}
          </span>
        ) : <Link2 className="h-[18px] w-[18px] mobile:h-4 mobile:w-4" strokeWidth={2} />}
        <span className="max-w-[16rem] truncate">{label}</span>
      </button>
      {isMobile ? (
        <BottomSheet open={open} onClose={() => setOpen(false)} title={t("tracking.link.dialogTitle")}>
          <div className="px-5 pb-4">{open && body}</div>
        </BottomSheet>
      ) : (
        <AnimatePresence>
          {open && (
            <Modal onDismiss={() => setOpen(false)}>
              <h2 className="mb-4 text-base font-bold text-text">{t("tracking.link.dialogTitle")}</h2>
              {body}
            </Modal>
          )}
        </AnimatePresence>
      )}
    </>
  );
}

/** What the account has for it: the status and progress, a favourite (with or without a status),
 * or nothing at all. A favourite on no list is still very much "on" AniList. */
function entryLabel(link: TrackerLink, t: (key: string) => string): string {
  const parts = link.entry?.status ? [t(`tracking.status.${link.entry.status}`), progressLabel(link)] : [];
  if (link.entry?.favourite) parts.push(t("tracking.link.favourite"));
  const label = parts.filter(Boolean).join(" · ");
  return label || t("tracking.link.notOnList");
}

function progressLabel(link: TrackerLink): string | null {
  const progress = link.entry?.progress ?? 0;
  if (progress <= 0 && !link.media.episodes) return null;
  return link.media.episodes ? `${progress}/${link.media.episodes}` : String(progress);
}

function TrackerLinkPanel({ accountId, tracker, link, searching, sourceId, animeId, searchName }: {
  accountId: number;
  tracker: TrackerId;
  link: TrackerLink | null;
  /** Not linked, and being looked for on the service right now. */
  searching: boolean;
  sourceId: string;
  animeId: string;
  searchName: string;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [choosing, setChoosing] = useState(false);
  const [confirmingRemove, setConfirmingRemove] = useState(false);
  const name = trackerName(tracker);
  // Favourites and taking a title off the list are AniList's alone here.
  const isAniList = tracker === "anilist";
  const linkKey = [TRACKING_KEY, tracker, "link", sourceId, animeId, accountId];
  const save = useMutation({
    mutationFn: (mediaId: number) => hibiki.tracking.setLink(tracker, sourceId, animeId, mediaId),
    onSuccess: (result) => {
      queryClient.setQueryData(linkKey, result);
      setChoosing(false);
    },
  });
  const favourite = useMutation({
    mutationFn: (value: boolean) => hibiki.tracking.setFavourite("anilist", sourceId, animeId, value),
    onSuccess: (result) => queryClient.setQueryData(linkKey, result),
  });
  const remove = useMutation({
    mutationFn: () => hibiki.tracking.removeFromList("anilist", sourceId, animeId),
    onSuccess: () => queryClient.setQueryData(linkKey, null),
  });
  const error = save.error ?? favourite.error ?? remove.error;
  const isFavourite = link?.entry?.favourite ?? false;

  return (
    <div>
      {link && !choosing && (
        <>
          <MediaCard media={link.media} caption={link.linkedBy === "user" ? t("tracking.link.linkedUser") : t("tracking.link.linkedAuto")} />
          <div className="mt-4">
            <TrackerEntryControls
              key={link.media.id}
              tracker={tracker}
              entry={link.entry?.status ? link.entry : null}
              episodes={link.media.episodes ?? null}
              save={async (change) => {
                const result = await hibiki.tracking.editLinked(tracker, sourceId, animeId, { ...change, expectedUserId: accountId, expectedMediaId: link.media.id });
                queryClient.setQueryData(linkKey, result);
              }}
            />
          </div>
          {confirmingRemove ? (
            <div className="mt-4 rounded-xl border border-rose-400/30 bg-rose-400/10 p-3 dark:border-rose-400/20 dark:bg-rose-400/5">
              <p className="text-xs leading-relaxed text-rose-700 dark:text-rose-200">{t("tracking.link.removeConfirm", { title: link.media.title })}</p>
              <div className="mt-2.5 flex gap-2">
                <button onClick={() => remove.mutate()} disabled={remove.isPending} className="rounded-lg bg-rose-500 px-3 py-1.5 text-xs font-bold text-white transition-opacity hover:opacity-90 disabled:opacity-50 mobile:rounded-full mobile:px-4 mobile:py-2">
                  {t("tracking.link.removeAction")}
                </button>
                <button onClick={() => setConfirmingRemove(false)} disabled={remove.isPending} className="rounded-lg px-3 py-1.5 text-xs font-semibold text-muted transition-colors hover:bg-text/[.06] disabled:opacity-50 mobile:rounded-full mobile:px-4 mobile:py-2">
                  {t("common.cancel")}
                </button>
              </div>
            </div>
          ) : (
            <div className="mt-2 flex flex-wrap gap-2">
              <a href={link.media.url} target="_blank" rel="noreferrer" className={SECONDARY_BUTTON}>
                <ExternalLink className="h-3.5 w-3.5" strokeWidth={2} />
                {t("tracking.link.open", { name })}
              </a>
              {isAniList && <button onClick={() => favourite.mutate(!isFavourite)} disabled={favourite.isPending} className={SECONDARY_BUTTON}>
                <Heart className={cn("h-3.5 w-3.5", isFavourite && "fill-current")} strokeWidth={2} />
                {isFavourite ? t("tracking.link.removeFavourite") : t("tracking.link.addFavourite")}
              </button>}
              {isAniList && link.entry?.status && (
                <button onClick={() => setConfirmingRemove(true)} className={cn(SECONDARY_BUTTON, "text-rose-500 hover:text-rose-500")}>
                  <Trash2 className="h-3.5 w-3.5" strokeWidth={2} />
                  {t("tracking.link.remove")}
                </button>
              )}
            </div>
          )}
          {/* A wrong automatic match is the one thing here only a person can fix - kept, but small:
              most of the time the match is right and this is not what anyone came for. */}
          {!confirmingRemove && (
            <button onClick={() => setChoosing(true)} className="mt-4 text-xs font-medium text-muted underline-offset-2 transition-colors hover:text-text hover:underline">
              {t("tracking.link.wrongTitle")}
            </button>
          )}
        </>
      )}
      {!link && !choosing && searching && (
        <p className="flex items-center gap-2 text-xs text-muted"><Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={2.25} />{t("tracking.link.finding", { name })}</p>
      )}
      {!link && !choosing && !searching && (
        <>
          <p className="text-xs leading-relaxed text-muted">{t("tracking.link.none", { name })}</p>
          <button onClick={() => setChoosing(true)} className={cn(SECONDARY_BUTTON, "mt-3")}>
            <Search className="h-3.5 w-3.5" strokeWidth={2} />
            {t("tracking.link.pick")}
          </button>
        </>
      )}
      {choosing && (
        <>
          <MediaSearch
            tracker={tracker}
            initialQuery={searchName}
            currentId={link?.media.id ?? null}
            busy={save.isPending}
            onPick={(media) => save.mutate(media.id)}
          />
          {(
            <button onClick={() => setChoosing(false)} className="mt-3 text-xs font-semibold text-muted transition-colors hover:text-text">
              {t("common.cancel")}
            </button>
          )}
        </>
      )}
      {error && <p className="mt-3 select-text text-xs text-rose-500">{error instanceof Error ? error.message : String(error)}</p>}
    </div>
  );
}

const SECONDARY_BUTTON = "inline-flex items-center gap-1.5 rounded-lg bg-text/[.07] px-3 py-1.5 text-xs font-semibold text-text transition-colors hover:bg-text/[.12] disabled:opacity-50 mobile:rounded-full mobile:px-3.5 mobile:py-2";

function MediaCard({ media, caption }: { media: TrackerMedia; caption?: string }) {
  const { t } = useTranslation();
  const facts = [media.year, media.format?.replace("_", " "), media.episodes ? t("tracking.link.episodes", { count: media.episodes }) : null].filter(Boolean);
  return (
    <div className="flex min-w-0 items-center gap-3">
      <div className="aspect-[2/3] w-11 shrink-0 overflow-hidden rounded-md bg-text/10">
        {media.coverUrl && <img src={media.coverUrl} alt="" className="h-full w-full object-cover" />}
      </div>
      <div className="min-w-0">
        <p className="line-clamp-2 text-sm font-semibold leading-snug text-text">{media.title}</p>
        {media.altTitle && <p className="truncate text-xs text-muted">{media.altTitle}</p>}
        <p className="mt-0.5 truncate text-xs text-muted">{[...facts, caption].filter(Boolean).join(" · ")}</p>
      </div>
    </div>
  );
}

function MediaSearch({ tracker, initialQuery, currentId, busy, onPick }: { tracker: TrackerId; initialQuery: string; currentId: number | null; busy: boolean; onPick: (media: TrackerMedia) => void }) {
  const { t } = useTranslation();
  const [text, setText] = useState(initialQuery);
  const [query, setQuery] = useState(initialQuery.trim());
  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(text.trim()), 350);
    return () => window.clearTimeout(timer);
  }, [text]);
  const results = useQuery({
    queryKey: [TRACKING_KEY, tracker, "search", query],
    queryFn: () => hibiki.tracking.search(tracker, query),
    enabled: query.length >= 2,
    staleTime: 5 * 60_000,
  });

  return (
    <div>
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" strokeWidth={2} />
        <input
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder={t("tracking.link.search", { name: trackerName(tracker) })}
          className="select-text h-9 w-full rounded-lg bg-text/[.06] pl-9 pr-9 text-sm text-text outline-none ring-1 ring-transparent placeholder:text-muted focus:ring-accent/50 mobile:h-10 mobile:rounded-xl"
        />
        {(results.isFetching || busy) && <Loader2 className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-muted" strokeWidth={2} />}
      </div>
      <div className="mt-2 max-h-[22rem] space-y-0.5 overflow-y-auto mobile:max-h-none">
        {results.data?.map((media) => (
          <button
            key={media.id}
            onClick={() => onPick(media)}
            disabled={busy}
            className={cn("w-full rounded-lg p-2 text-left transition-colors hover:bg-text/[.06] active:bg-text/[.08] disabled:opacity-50", media.id === currentId && "bg-text/[.06]")}
          >
            <MediaCard media={media} />
          </button>
        ))}
        {results.data?.length === 0 && <p className="px-2 py-6 text-center text-xs text-muted">{t("tracking.link.noResults")}</p>}
      </div>
    </div>
  );
}
