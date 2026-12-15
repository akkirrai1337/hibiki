import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { CornerDownRight, MessageSquare, Pencil, Send, ThumbsDown, ThumbsUp, Trash2, UserRound } from "lucide-react";
import type { CommentSort, SourceComment, SourceInfo } from "@shared/types";
import { hibiki } from "@/lib/hibiki";
import { CatalogModeMenu } from "@/components/CatalogModeMenu";
import { ErrorBanner } from "@/components/ErrorBanner";
import { splitMentions } from "@/lib/commentText";
import { useSignInPrompt } from "@/components/SignInPrompt";
import { cn } from "@/lib/cn";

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
 */
export function CommentsSection({ source, animeId }: { source: SourceInfo; animeId: string }) {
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

  if (!hasComments) return null;

  // A source with comments but no account of its own has nobody to sign in as: there is nothing to
  // prompt for, so its actions go straight through and it answers for them itself.
  const signedIn = !!account.data || !source.capabilities.includes("ACCOUNT");
  const viewerId = account.data?.id ?? null;
  // By id: a comment posted since the first page arrived moves the next page by one.
  const comments = [...new Map((thread.data?.pages.flat() ?? []).map((comment) => [comment.id, comment])).values()];

  return (
    <section className="px-8 pt-10 mobile:px-4 mobile:pt-8">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2 className="flex items-center gap-2 text-xl font-bold tracking-[-.02em] text-text mobile:text-lg">
          <MessageSquare className="h-[18px] w-[18px] text-muted" strokeWidth={2} />
          {t("detail.comments.title")}
        </h2>
        {sorts.length > 1 && sort && (
          <CatalogModeMenu
            label={t("detail.comments.sort.title")}
            value={sort}
            options={sorts.map((option) => ({ value: option, label: t(`detail.comments.sort.${option}`) }))}
            onChange={setSort}
          />
        )}
      </div>

      <Composer source={source} animeId={animeId} signedIn={signedIn} />

      {thread.isError && <ErrorBanner message={(thread.error as Error).message} />}
      {thread.isPending && <CommentsSkeleton />}
      {!thread.isPending && comments.length === 0 && !thread.isError && (
        <p className="py-6 text-sm text-muted">{t("detail.comments.empty")}</p>
      )}

      <div className={cn("flex flex-col gap-5 transition-opacity", thread.isPlaceholderData && "opacity-50")}>
        {comments.map((comment) => (
          <Comment key={comment.id} comment={comment} source={source} animeId={animeId} signedIn={signedIn} viewerId={viewerId} />
        ))}
      </div>

      {thread.hasNextPage && (
        <button
          onClick={() => thread.fetchNextPage()}
          disabled={thread.isFetchingNextPage || thread.isPlaceholderData}
          className="mt-6 rounded-xl border border-border px-4 py-2.5 text-sm font-semibold text-text/80 transition-colors hover:bg-text/[.06] hover:text-text disabled:opacity-60"
        >
          {thread.isFetchingNextPage ? t("detail.comments.loading") : t("detail.comments.loadMore")}
        </button>
      )}
    </section>
  );
}

function Comment({
  comment,
  source,
  animeId,
  signedIn,
  viewerId,
  isReply = false,
}: {
  comment: SourceComment;
  source: SourceInfo;
  animeId: string;
  signedIn: boolean;
  viewerId: string | null;
  isReply?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const sourceId = source.id;
  const promptSignIn = useSignInPrompt();
  const [repliesOpen, setRepliesOpen] = useState(false);
  const [replying, setReplying] = useState(false);
  const [editing, setEditing] = useState(false);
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
            {new Date(comment.createdAt).toLocaleDateString(i18n.language, { day: "numeric", month: "short", year: "numeric" })}
          </span>
        </div>
        {editing ? (
          <Composer source={source} animeId={animeId} signedIn={signedIn} edited={comment} compact onPosted={() => setEditing(false)} onCancel={() => setEditing(false)} />
        ) : (
          <div className="mt-1 select-text whitespace-pre-wrap text-sm leading-relaxed [overflow-wrap:anywhere] text-text/90">
            <CommentText text={comment.text} />
          </div>
        )}

        <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1.5">
          <Votes source={source} animeId={animeId} comment={comment} signedIn={signedIn} />
          <button
            onClick={() => (signedIn ? setReplying((open) => !open) : promptSignIn(source))}
            className={ACTION}
          >
            <CornerDownRight className="h-3 w-3" strokeWidth={2.5} />
            {t("detail.comments.reply")}
          </button>
          {own && !editing && (
            <button onClick={() => setEditing(true)} className={ACTION}>
              <Pencil className="h-3 w-3" strokeWidth={2.5} />
              {t("detail.comments.edit")}
            </button>
          )}
          {own && !editing && <DeleteButton sourceId={sourceId} animeId={animeId} commentId={comment.id} />}
          {(comment.replyCount ?? 0) > 0 && (
            <button
              onClick={() => setRepliesOpen((open) => !open)}
              className="text-xs font-semibold text-muted transition-colors hover:text-text"
            >
              {repliesOpen
                ? t("detail.comments.hideReplies")
                : t("detail.comments.showReplies", { count: comment.replyCount ?? 0 })}
            </button>
          )}
        </div>

        {replying && (
          <Composer
            source={source}
            animeId={animeId}
            signedIn={signedIn}
            parentId={comment.id}
            compact
            onPosted={() => {
              setReplying(false);
              setRepliesOpen(true);
            }}
          />
        )}

        {repliesOpen && (
          <div className="mt-4 flex flex-col gap-4 border-l border-border pl-1">
            {replies.isPending && <p className="text-xs text-muted">{t("detail.comments.loading")}</p>}
            {replies.isError && <ErrorBanner message={(replies.error as Error).message} />}
            {(replies.data ?? []).map((reply) => (
              <Comment key={reply.id} comment={reply} source={source} animeId={animeId} signedIn={signedIn} viewerId={viewerId} isReply />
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
 * The box itself is the same signed in or out. What changes is where pressing send goes: to the
 * source, or to the sign-in prompt. The draft is left in the field either way, so coming back from
 * signing in means pressing send again rather than typing it again.
 */
function Composer({
  source,
  animeId,
  signedIn,
  parentId,
  edited,
  compact = false,
  onPosted,
  onCancel,
}: {
  source: SourceInfo;
  animeId: string;
  signedIn: boolean;
  parentId?: string;
  /** The comment being rewritten, instead of a new one being written. */
  edited?: SourceComment;
  compact?: boolean;
  onPosted?: () => void;
  onCancel?: () => void;
}) {
  const { t } = useTranslation();
  const sourceId = source.id;
  const queryClient = useQueryClient();
  const promptSignIn = useSignInPrompt();
  const [text, setText] = useState(edited?.text ?? "");
  // One line high, and as many as the text takes from there; past max-h it scrolls.
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const field = fieldRef.current;
    if (!field) return;
    field.style.height = "auto";
    // scrollHeight leaves the border out, the box's height counts it in.
    field.style.height = `${field.scrollHeight + field.offsetHeight - field.clientHeight}px`;
  }, [text]);

  const post = useMutation({
    mutationFn: async () => {
      if (edited) await hibiki.sources.comments.edit(sourceId, { commentId: edited.id, text: text.trim() });
      else await hibiki.sources.comments.post(sourceId, { animeId, text: text.trim(), parentId: parentId ?? null });
    },
    onSuccess: async () => {
      if (!edited) setText("");
      // Refetched rather than spliced in: the source assigns the id, the timestamp and the author
      // name, and a locally invented row would differ from the one everyone else sees.
      await queryClient.invalidateQueries({ queryKey: ["comments", sourceId, animeId] });
      onPosted?.();
    },
  });

  const canSubmit = text.trim().length > 0 && !post.isPending;
  const submit = () => {
    if (!canSubmit) return;
    if (!signedIn) return promptSignIn(source);
    post.mutate();
  };

  return (
    <form
      className={cn("mb-6", compact && "mb-0 mt-3")}
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      {/* The send control sits inside the field rather than under it. A button on its own line
          added a block of empty space between this box and whatever follows it, which read as the
          thread being misaligned rather than as a form having a button. */}
      <div className="relative">
        <textarea
          ref={fieldRef}
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            // Enter sends, Shift+Enter breaks the line - the shape every comment box has. Without
            // it the only way to send is a mouse trip to a corner of the field.
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              submit();
            } else if (event.key === "Escape") onCancel?.();
          }}
          rows={1}
          autoFocus={compact}
          placeholder={t(parentId ? "detail.comments.replyPlaceholder" : "detail.comments.placeholder")}
          className="no-scrollbar block max-h-48 w-full resize-none rounded-[22px] border border-border bg-text/[.04] py-[11px] pl-4 pr-12 text-sm leading-5 text-text outline-none transition-colors placeholder:text-muted focus:border-accent/70"
        />
        <button
          type="submit"
          disabled={!canSubmit}
          aria-label={t(edited ? "detail.comments.save" : "detail.comments.post")}
          title={t(edited ? "detail.comments.save" : "detail.comments.post")}
          className={cn(
            "absolute bottom-1.5 right-1.5 flex h-8 w-8 items-center justify-center rounded-full transition-colors",
            canSubmit ? "bg-accent text-accent-fg hover:brightness-110" : "text-muted",
          )}
        >
          <Send className="h-4 w-4" strokeWidth={2.25} />
        </button>
      </div>
      {onCancel && (
        <button type="button" onClick={onCancel} className={cn(ACTION, "mt-1.5")}>{t("common.cancel")}</button>
      )}
      {post.isError && <ErrorBanner className="mt-2" message={(post.error as Error).message} />}
    </form>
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
        disabled ? "cursor-default" : "hover:bg-text/[.06] hover:text-text",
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
            <summary className="inline cursor-pointer rounded bg-text/[.12] px-1.5 py-0.5 text-xs font-semibold text-text/80 marker:content-none hover:bg-text/[.18]">
              {part.label}
            </summary>
            <span className="rounded bg-text/[.08] px-1 py-0.5">{part.value}</span>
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
          <div className="h-9 w-9 shrink-0 rounded-full bg-text/[.06]" />
          <div className="flex-1">
            <div className="h-3.5 w-32 rounded bg-text/[.07]" />
            <div className="mt-2.5 h-3 w-full rounded bg-text/[.05]" />
            <div className="mt-1.5 h-3 w-3/5 rounded bg-text/[.05]" />
          </div>
        </div>
      ))}
    </div>
  );
}
