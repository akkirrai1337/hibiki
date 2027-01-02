import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Clock, CornerDownRight, Flame, Hourglass, MessageSquare, Pencil, ThumbsDown, ThumbsUp, Trash2, UserRound } from "lucide-react";
import type { CommentSort, SourceComment, SourceInfo } from "@shared/types";
import { hibiki } from "@/lib/hibiki";
import { CatalogModeMenu } from "@/components/CatalogModeMenu";
import { CommentBar, type CommentTarget } from "@/components/CommentBar";
import { ErrorBanner } from "@/components/ErrorBanner";
import { splitMentions } from "@/lib/commentText";
import { useSignInPrompt } from "@/components/SignInPrompt";
import { cn } from "@/lib/cn";
import { formatDate } from "@/lib/dateFormat";

/**
 * A title's comments, from the source itself.
 *
 * Everything below the network was already in place - the extension contract has listComments and
 * postComment, YummyAnime implements both, and main already forwards them - and nothing in the app
 * ever showed them. This is that screen.
 *
 * Reading needs no account and posting does, which is the source's rule, not this component's: it
 * asks for an account only where one is required, so a signed-out visitor still gets the thread.
 *
 * Nothing here is hidden or disabled for want of one. A signed-out visitor sees the same box and the
 * same buttons, and pressing them asks for the account (see SignInPrompt) - a comment field that is
 * simply absent, and vote buttons that are simply dead, both read as the feature being broken.
 *
 * Comments are written in one field floating at the bottom of the screen (CommentBar), there only once the
 * page is scrolled down to them. `onFieldShown` tells the page, whose own pinned buttons give way on the
 * phone; `fieldHidden` keeps it away while the page has something else down there.
 */
export function CommentsSection({ source, animeId, fieldHidden = false, onFieldShown, deferList = false }: { source: SourceInfo; animeId: string; fieldHidden?: boolean; onFieldShown?: (shown: boolean) => void; deferList?: boolean }) {
  const { t } = useTranslation();
  const sourceId = source.id;
  const hasComments = source.capabilities.includes("COMMENTS");

  // Same key the source settings dialog signs in and out under, so this section knows about it the
  // moment that happens rather than a refetch later.
  const account = useQuery({
    queryKey: ["sourceAccount", sourceId],
    queryFn: () => hibiki.sources.account.get(sourceId),
    enabled: hasComments && source.capabilities.includes("ACCOUNT"),
  });

  const sorts = source.commentSorts ?? [];
  const [sort, setSort] = useState<CommentSort | undefined>(sorts[0]);

  const thread = useInfiniteQuery({
    queryKey: ["comments", sourceId, animeId, "thread", sort ?? null],
    initialPageParam: 0,
    queryFn: ({ pageParam }) => hibiki.sources.comments.list(sourceId, { animeId, offset: pageParam, sort }),
    // The source decides its own page size, and says it is done by answering with nothing - so the
    // next offset is however many have arrived, not a page count times a size this end guessed.
    getNextPageParam: (lastPage, allPages) =>
      lastPage.length === 0 ? undefined : allPages.reduce((count, page) => count + page.length, 0),
    enabled: hasComments,
    // Another order of the same thread: the comments on screen stay, dimmed, until it arrives - an empty
    // list in between made the page shorter and moved it under the finger.
    placeholderData: (previous, query) => (query?.queryKey[1] === sourceId && query.queryKey[2] === animeId ? previous : undefined),
  });

  // By id: a comment posted since the first page arrived moves the next page by one.
  const comments = useMemo(
    () => [...new Map((thread.data?.pages.flat() ?? []).map((comment) => [comment.id, comment])).values()],
    [thread.data],
  );
  // `deferList`: the page opens at its top, and the comments - most of a title page's elements - are a
  // screen or more below. Building them in a render of their own, which React does in short slices,
  // leaves the page's first frame to what is on screen.
  const [deferred] = useState(deferList);
  const listed = useDeferredValue(comments, deferred ? NO_COMMENTS : comments);

  const queryClient = useQueryClient();
  const promptSignIn = useSignInPrompt();
  const sectionRef = useRef<HTMLElement>(null);
  const viewerId = account.data?.id ?? null;
  const [selection, setSelection] = useState<{ owner: string | null; target: CommentTarget } | null>(null);
  const target = selection?.owner === viewerId ? selection.target : null;
  // One draft for each thing being written, so answering someone does not lose a comment half written.
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const draftVersions = useRef(new Map<string, number>());
  const [openReplies, setOpenReplies] = useState<ReadonlySet<string>>(() => new Set());
  const key = JSON.stringify([viewerId, draftKey(target)]);
  const guestKey = JSON.stringify([null, "new"]);
  useEffect(() => {
    if (!viewerId) return;
    const viewerKey = JSON.stringify([viewerId, "new"]);
    setDrafts((current) => {
      const { [guestKey]: guest, ...rest } = current;
      return guest === undefined ? current : { ...rest, [viewerKey]: rest[viewerKey] ?? guest };
    });
  }, [viewerId, guestKey]);
  useEffect(() => {
    if (selection && selection.owner !== viewerId) setSelection(null);
  }, [viewerId, selection]);
  const text = drafts[key] ?? (target?.kind === "edit" ? target.comment.text : "");

  const post = useMutation({
    mutationFn: async ({ target, text }: { target: CommentTarget | null; text: string; key: string; version: number }) => {
      if (target?.kind === "edit") await hibiki.sources.comments.edit(sourceId, { commentId: target.comment.id, text });
      else await hibiki.sources.comments.post(sourceId, { animeId, text, parentId: target?.comment.id ?? null });
    },
    onSuccess: async (_, sent) => {
      if ((draftVersions.current.get(sent.key) ?? 0) === sent.version) {
        setDrafts(({ [sent.key]: _sent, ...rest }) => rest);
        setSelection((current) => current?.target === sent.target && JSON.stringify([current.owner, draftKey(current.target)]) === sent.key ? null : current);
      }
      const reply = sent.target?.kind === "reply" ? sent.target.comment.id : undefined;
      if (reply) setOpenReplies((open) => new Set(open).add(reply));
      // Refetched rather than spliced in: the source assigns the id, the timestamp and the author
      // name, and a locally invented row would differ from the one everyone else sees.
      await queryClient.invalidateQueries({ queryKey: ["comments", sourceId, animeId] });
    },
  });
  const chooseTarget = (next: CommentTarget | null) => {
    post.reset();
    setSelection(next ? { owner: viewerId, target: next } : null);
  };

  // The field is there from the moment the section's top is well clear of the screen's bottom edge.
  const [reached, setReached] = useState(false);
  useEffect(() => {
    const section = sectionRef.current;
    if (!section) return;
    const observer = new IntersectionObserver(([entry]) => setReached(entry.isIntersecting), { rootMargin: "0px 0px -200px 0px" });
    observer.observe(section);
    return () => observer.disconnect();
  }, [hasComments]);
  const fieldShown = hasComments && reached && !fieldHidden;
  const fieldShownRef = useRef(onFieldShown);
  fieldShownRef.current = onFieldShown;
  useEffect(() => {
    if (!fieldShown) return;
    fieldShownRef.current?.(true);
    return () => fieldShownRef.current?.(false);
  }, [fieldShown]);

  // The comment being answered stays in sight above the field.
  const targetId = target?.comment.id;
  useEffect(() => {
    if (targetId !== undefined) bringIntoSight(commentRow(sectionRef.current, targetId), "smooth");
  }, [targetId]);
  // The keyboard opening takes half the screen. The comments move up with the field, or they would be left
  // under the keyboard, and the field, finding itself no longer at the comments, would go away.
  useEffect(() => {
    const onResize = () => {
      const section = sectionRef.current;
      if (!section || !document.activeElement?.closest("[data-comment-bar]")) return;
      const row = targetId === undefined ? null : commentRow(section, targetId);
      if (row) bringIntoSight(row, "instant");
      else if (section.getBoundingClientRect().top > window.innerHeight - 220) section.querySelector("h2")?.scrollIntoView({ block: "center" });
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [targetId]);

  if (!hasComments) return null;

  // A source with comments but no account of its own has nobody to sign in as: there is nothing to
  // prompt for, so its actions go straight through and it answers for them itself.
  const signedIn = !!account.data || !source.capabilities.includes("ACCOUNT");
  const shared: ThreadProps = {
    source,
    animeId,
    signedIn,
    viewerId,
    target,
    onTarget: chooseTarget,
    openReplies,
    onToggleReplies: (id) => setOpenReplies((open) => {
      const next = new Set(open);
      if (!next.delete(id)) next.add(id);
      return next;
    }),
  };

  return (
    // Never so short that the field's line (see `reached`) could not be scrolled to.
    <section ref={sectionRef} className="min-h-72 px-(--page-pad-x) pb-16 pt-10 mobile:px-4 mobile:pb-14 mobile:pt-8">
      <div className="mb-5 flex items-center gap-3.5">
        <h2 className="flex items-center gap-2 text-xl font-bold tracking-[-.02em] text-text mobile:text-lg">
          <MessageSquare className="h-[18px] w-[18px] text-muted" strokeWidth={2} />
          {t("detail.comments.title")}
        </h2>
        {sorts.length > 1 && sort && (
          <CatalogModeMenu
            label={t("detail.comments.sort.title")}
            besideTitle
            value={sort}
            options={sorts.map((option) => ({ value: option, label: t(`detail.comments.sort.${option}`), icon: SORT_ICONS[option] }))}
            onChange={setSort}
          />
        )}
      </div>

      {thread.isError && <ErrorBanner message={(thread.error as Error).message} />}
      {thread.isPending && <CommentsSkeleton />}
      {!thread.isPending && comments.length === 0 && !thread.isError && (
        <p className="py-6 text-sm text-muted">{t("detail.comments.empty")}</p>
      )}

      <div className={cn("flex flex-col gap-5 transition-opacity", thread.isPlaceholderData && "opacity-50")}>
        {listed.map((comment) => (
          <Comment key={comment.id} comment={comment} {...shared} />
        ))}
      </div>

      {thread.hasNextPage && (
        <button
          onClick={() => thread.fetchNextPage()}
          disabled={thread.isFetchingNextPage || thread.isPlaceholderData}
          className="mt-6 rounded-xl border border-border px-4 py-2.5 text-sm font-semibold text-text/80 transition-colors hover:bg-text/6 hover:text-text disabled:opacity-60"
        >
          {thread.isFetchingNextPage ? t("detail.comments.loading") : t("detail.comments.loadMore")}
        </button>
      )}

      {/* The same signed in or out. What changes is where pressing send goes: to the source, or to the
          sign-in prompt. The draft is left in the field either way, so coming back from signing in means
          pressing send again rather than typing it again. */}
      <CommentBar
        shown={fieldShown}
        target={target}
        text={text}
        pending={post.isPending}
        error={post.isError ? (post.error as Error).message : null}
        onChange={(value) => {
          draftVersions.current.set(key, (draftVersions.current.get(key) ?? 0) + 1);
          setDrafts((current) => ({ ...current, [key]: value }));
        }}
        onSubmit={() => {
          if (!signedIn) return promptSignIn(source);
          if (target?.kind === "edit" && target.comment.authorId !== viewerId) return;
          post.mutate({ target, text: text.trim(), key, version: draftVersions.current.get(key) ?? 0 });
        }}
        onCancelTarget={() => {
          // An edit taken back starts from the comment's own text the next time.
          draftVersions.current.set(key, (draftVersions.current.get(key) ?? 0) + 1);
          setDrafts(({ [key]: _dropped, ...rest }) => rest);
          chooseTarget(null);
        }}
      />
    </section>
  );
}

const NO_COMMENTS: SourceComment[] = [];

const SORT_ICONS: Record<CommentSort, typeof Clock> = { new: Clock, nice: Flame, old: Hourglass };

const draftKey = (target: CommentTarget | null) => (target ? `${target.kind}:${target.comment.id}` : "new");

/** A comment's own row of buttons, under its text: what is brought into sight when it is being answered. */
const commentRow = (section: HTMLElement | null, id: string) => section?.querySelector(`[data-comment-row="${CSS.escape(id)}"]`);

/**
 * Scrolls a row out from under the field, or down from behind what floats at the top (its scroll margins
 * are those two heights). Not `block: "nearest"`: Chromium leaves a row alone that is on the screen at all,
 * margins or not - and under the field it is.
 */
function bringIntoSight(row: Element | null | undefined, behavior: ScrollBehavior) {
  if (!row) return;
  const { top, bottom } = row.getBoundingClientRect();
  const margins = getComputedStyle(row);
  if (bottom > window.innerHeight - parseFloat(margins.scrollMarginBottom)) row.scrollIntoView({ block: "end", behavior });
  else if (top < parseFloat(margins.scrollMarginTop)) row.scrollIntoView({ block: "start", behavior });
}

/** What every comment of the thread, at any depth, is given alike. */
interface ThreadProps {
  source: SourceInfo;
  animeId: string;
  signedIn: boolean;
  viewerId: string | null;
  /** The comment the field is answering or editing. */
  target: CommentTarget | null;
  onTarget: (target: CommentTarget | null) => void;
  openReplies: ReadonlySet<string>;
  onToggleReplies: (id: string) => void;
}

function Comment({ comment, isReply = false, ...shared }: ThreadProps & { comment: SourceComment; isReply?: boolean }) {
  const { source, animeId, signedIn, viewerId, target, onTarget, openReplies, onToggleReplies } = shared;
  const { t, i18n } = useTranslation();
  const sourceId = source.id;
  const promptSignIn = useSignInPrompt();
  const repliesOpen = openReplies.has(comment.id);
  const targeted = target?.comment.id === comment.id ? target.kind : null;
  const editing = targeted === "edit";
  const own = viewerId !== null && comment.authorId === viewerId;

  // Replies are their own request, made only when someone asks for them: a thread page already
  // carries the count, and fetching every branch of every comment up front would be one request per
  // comment for branches most people never open.
  const replies = useQuery({
    queryKey: ["comments", sourceId, animeId, comment.id],
    queryFn: () => hibiki.sources.comments.list(sourceId, { animeId, parentId: comment.id }),
    enabled: repliesOpen,
  });

  return (
    <article className={cn("flex gap-3", isReply && "ml-6")}>
      <Avatar name={comment.authorName} url={comment.authorAvatarUrl} />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="truncate text-sm font-semibold text-text">{comment.authorName}</span>
          <span className="shrink-0 text-xs text-muted">
            {formatDate(comment.createdAt, i18n.language, { day: "numeric", month: "short", year: "numeric" })}
          </span>
        </div>
        <div className="mt-1 select-text whitespace-pre-wrap text-sm leading-relaxed wrap-anywhere text-text/90">
          <CommentText text={comment.text} />
        </div>

        <div data-comment-row={comment.id} className="mt-1.5 flex scroll-mb-36 scroll-mt-24 flex-wrap items-center gap-x-4 gap-y-1.5">
          <Votes source={source} animeId={animeId} comment={comment} signedIn={signedIn} />
          <button
            onClick={() => (signedIn ? onTarget(targeted === "reply" ? null : { kind: "reply", comment }) : promptSignIn(source))}
            className={cn(ACTION, targeted === "reply" && "text-text")}
          >
            <CornerDownRight className="h-3 w-3" strokeWidth={2.5} />
            {t("detail.comments.reply")}
          </button>
          {own && !editing && (
            <button onClick={() => onTarget({ kind: "edit", comment })} className={ACTION}>
              <Pencil className="h-3 w-3" strokeWidth={2.5} />
              {t("detail.comments.edit")}
            </button>
          )}
          {own && !editing && <DeleteButton sourceId={sourceId} animeId={animeId} commentId={comment.id} />}
          {(comment.replyCount ?? 0) > 0 && (
            <button
              onClick={() => onToggleReplies(comment.id)}
              className="text-xs font-semibold text-muted transition-colors hover:text-text"
            >
              {repliesOpen
                ? t("detail.comments.hideReplies")
                : t("detail.comments.showReplies", { count: comment.replyCount ?? 0 })}
            </button>
          )}
        </div>

        {repliesOpen && (
          <div className="mt-4 flex flex-col gap-4 border-l border-border pl-1">
            {replies.isPending && <p className="text-xs text-muted">{t("detail.comments.loading")}</p>}
            {replies.isError && <ErrorBanner message={(replies.error as Error).message} />}
            {(replies.data ?? []).map((reply) => (
              <Comment key={reply.id} comment={reply} {...shared} isReply />
            ))}
          </div>
        )}
      </div>
    </article>
  );
}

const ACTION = "inline-flex items-center gap-1 text-xs font-semibold text-muted transition-colors hover:text-text mobile:py-1.5";

/** Asks once more in place: the second press deletes, anything else within a few seconds forgets the first. */
function DeleteButton({ sourceId, animeId, commentId }: { sourceId: string; animeId: string; commentId: string }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [asking, setAsking] = useState(false);
  useEffect(() => {
    if (!asking) return;
    const timer = window.setTimeout(() => setAsking(false), 4000);
    return () => window.clearTimeout(timer);
  }, [asking]);
  const remove = useMutation({
    mutationFn: () => hibiki.sources.comments.remove(sourceId, { commentId }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["comments", sourceId, animeId] }),
    onSettled: () => setAsking(false),
  });
  return (
    <>
      <button
        onClick={() => (asking ? remove.mutate() : setAsking(true))}
        disabled={remove.isPending}
        className={cn(ACTION, (asking || remove.isPending) && "text-rose-500 hover:text-rose-500")}
      >
        <Trash2 className="h-3 w-3" strokeWidth={2.5} />
        {t(asking || remove.isPending ? "detail.comments.deleteConfirm" : "detail.comments.delete")}
      </button>
      {remove.isError && <span className="text-xs text-rose-500">{(remove.error as Error).message}</span>}
    </>
  );
}

/**
 * One comment's up and down votes.
 *
 * Counts come from the source and so does the viewer's own vote, which is what lets a pressed
 * button look pressed. Pressing the one already chosen takes the vote back, the way every site with
 * these buttons behaves.
 *
 * Signed out, the buttons still show the counts and still respond - they ask for the account. They
 * used to be `disabled`, which is the one state that looks identical to a feature that is broken.
 */
function Votes({
  source,
  animeId,
  comment,
  signedIn,
}: {
  source: SourceInfo;
  animeId: string;
  comment: SourceComment;
  signedIn: boolean;
}) {
  const sourceId = source.id;
  const promptSignIn = useSignInPrompt();
  const queryClient = useQueryClient();
  const [pending, setPending] = useState<number | null>(null);

  const vote = useMutation({
    mutationFn: (next: number) => hibiki.sources.comments.vote(sourceId, { commentId: comment.id, vote: next }),
    onMutate: (next) => setPending(next),
    // Refetched rather than counted locally: the source owns these numbers, and a vote that was
    // refused (a deleted comment, a rate limit) must not leave a number here that nobody else sees.
    onSettled: async () => {
      await queryClient.invalidateQueries({ queryKey: ["comments", sourceId, animeId] });
      setPending(null);
    },
  });

  const cast = (next: number) => (signedIn ? vote.mutate(next) : promptSignIn(source));
  const current = pending ?? comment.viewerVote ?? 0;
  const likes = (comment.likes ?? 0) + (pending === 1 && comment.viewerVote !== 1 ? 1 : 0);
  const dislikes = (comment.dislikes ?? 0) + (pending === -1 && comment.viewerVote !== -1 ? 1 : 0);

  return (
    <span className="flex items-center gap-1">
      <VoteButton
        icon={ThumbsUp}
        count={likes}
        active={current === 1}
        disabled={vote.isPending}
        onClick={() => cast(current === 1 ? 0 : 1)}
        activeClassName="text-emerald-400"
      />
      <VoteButton
        icon={ThumbsDown}
        count={dislikes}
        active={current === -1}
        disabled={vote.isPending}
        onClick={() => cast(current === -1 ? 0 : -1)}
        activeClassName="text-rose-400"
      />
    </span>
  );
}

function VoteButton({
  icon: Icon,
  count,
  active,
  disabled,
  onClick,
  activeClassName,
}: {
  icon: typeof ThumbsUp;
  count: number;
  active: boolean;
  disabled: boolean;
  onClick: () => void;
  activeClassName: string;
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className={cn(
        "inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-semibold transition-colors",
        active ? activeClassName : "text-muted",
        disabled ? "cursor-default" : "hover:bg-text/6 hover:text-text",
      )}
    >
      <Icon className={cn("h-3.5 w-3.5", active && "fill-current")} strokeWidth={2.25} />
      {count > 0 ? count : ""}
    </button>
  );
}

function CommentText({ text }: { text: string }) {
  return (
    <>
      {splitMentions(text).map((part, index) =>
        part.type === "mention" ? (
          <span key={index} className="font-semibold text-accent-text">@{part.name}</span>
        ) : part.type === "spoiler" ? (
          <details key={index} className="inline">
            <summary className="inline cursor-pointer rounded-sm bg-text/12 px-1.5 py-0.5 text-xs font-semibold text-text/80 marker:content-none hover:bg-text/18">
              {part.label}
            </summary>
            <span className="rounded-sm bg-text/8 px-1 py-0.5">{part.value}</span>
          </details>
        ) : (
          part.value
        ),
      )}
    </>
  );
}

function Avatar({ name, url }: { name: string; url?: string | null }) {
  return (
    <div className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-full bg-text/[.07]">
      {url ? (
        <img src={url} alt="" className="h-full w-full object-cover" />
      ) : name ? (
        <span className="text-sm font-bold text-muted">{name.slice(0, 1).toUpperCase()}</span>
      ) : (
        <UserRound className="h-4 w-4 text-muted" strokeWidth={2} />
      )}
    </div>
  );
}

function CommentsSkeleton() {
  return (
    <div className="flex flex-col gap-5">
      {Array.from({ length: 3 }).map((_, index) => (
        <div key={index} className="flex animate-pulse gap-3">
          <div className="h-9 w-9 shrink-0 rounded-full bg-text/6" />
          <div className="flex-1">
            <div className="h-3.5 w-32 rounded-sm bg-text/[.07]" />
            <div className="mt-2.5 h-3 w-full rounded-sm bg-text/5" />
            <div className="mt-1.5 h-3 w-3/5 rounded-sm bg-text/5" />
          </div>
        </div>
      ))}
    </div>
  );
}
