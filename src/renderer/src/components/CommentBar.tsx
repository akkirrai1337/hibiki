import { useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { AnimatePresence, motion } from "motion/react";
import { CornerDownRight, Pencil, Send, X } from "lucide-react";
import type { SourceComment } from "@shared/types";
import { ErrorBanner } from "@/components/ErrorBanner";
import { cn } from "@/lib/cn";
import { splitMentions } from "@/lib/commentText";
import { usePopoverTheme } from "@/lib/usePopoverTheme";

/** What the field writes when it is not a new comment: an answer to one, or one's own rewritten. */
export interface CommentTarget {
  kind: "reply" | "edit";
  comment: SourceComment;
}

/** The comment in one line. A spoiler stays its label: opening it is the reader's own choice. */
const inOneLine = (text: string) =>
  splitMentions(text)
    .map((part) => (part.type === "mention" ? `@${part.name}` : part.type === "spoiler" ? `[${part.label}]` : part.value))
    .join("")
    .replace(/\s+/g, " ")
    .trim();

/**
 * The one field of the comments, floating at the bottom of the screen the way a messenger's does, while
 * the comments are what is being read (`shown`, see CommentsSection). New comments, answers and edits are
 * all written here; a line over the field says which one it is and takes it back.
 *
 * Portaled like the phone's pinned buttons (MobileActionBar), whose place it takes there: a page
 * transition moves the page's box, and fixed children with it.
 */
export function CommentBar({ shown, target, text, pending, error, onChange, onSubmit, onCancelTarget }: {
  shown: boolean;
  target: CommentTarget | null;
  text: string;
  pending: boolean;
  error: string | null;
  onChange: (text: string) => void;
  onSubmit: () => void;
  onCancelTarget: () => void;
}) {
  return createPortal(
    <AnimatePresence>
      {shown && (
        <motion.div
          initial={{ opacity: 0, y: 18 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 18 }}
          transition={{ duration: 0.2, ease: [0.2, 0.8, 0.2, 1] }}
          className="pointer-events-none fixed left-(--sidebar-width,0px) right-0 z-40 px-(--page-pad-x) mobile:px-3"
          style={{ bottom: "calc(0.75rem + var(--safe-bottom, 0px))" }}
        >
          {/* The page dims into its own colour around the field, so the text passing behind it does not show
              under it. On the phone that shade is already there, the pinned buttons' own. */}
          <div className="absolute inset-x-0 -bottom-3 -top-6 -z-10 bg-linear-to-t from-bg via-bg/85 to-transparent mobile:hidden" />
          <Field {...{ target, text, pending, error, onChange, onSubmit, onCancelTarget }} />
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}

function Field({ target, text, pending, error, onChange, onSubmit, onCancelTarget }: Omit<Parameters<typeof CommentBar>[0], "shown">) {
  const { t } = useTranslation();
  const popoverTheme = usePopoverTheme();
  const fieldRef = useRef<HTMLTextAreaElement>(null);

  // One line high, and as many as the text takes from there; past max-h it scrolls.
  useLayoutEffect(() => {
    const field = fieldRef.current;
    if (!field) return;
    field.style.height = "auto";
    field.style.height = `${field.scrollHeight}px`;
  }, [text]);

  // "Reply" and "Edit" go straight to typing. In a layout effect, which still runs inside the press: later
  // than that, and a phone would focus the field without opening its keyboard.
  const targetKey = target && `${target.kind}:${target.comment.id}`;
  const seenTarget = useRef(targetKey);
  useLayoutEffect(() => {
    if (seenTarget.current === targetKey) return;
    seenTarget.current = targetKey;
    const field = fieldRef.current;
    if (!targetKey || !field) return;
    field.focus({ preventScroll: true });
    field.setSelectionRange(field.value.length, field.value.length);
  }, [targetKey]);

  const canSubmit = text.trim().length > 0 && !pending;
  const submitLabel = t(target?.kind === "edit" ? "detail.comments.save" : "detail.comments.post");
  const TargetIcon = target?.kind === "edit" ? Pencil : CornerDownRight;

  return (
    <form
      data-comment-bar
      onSubmit={(event) => {
        event.preventDefault();
        if (canSubmit) onSubmit();
      }}
      className="pointer-events-auto"
    >
      {error && <div className="mb-2 rounded-xl bg-app-popover" style={popoverTheme}><ErrorBanner message={error} /></div>}
      <div
        className="overflow-hidden rounded-[22px] border border-text/15 bg-app-popover shadow-[0_10px_30px_rgba(0,0,0,0.5)] transition-colors focus-within:border-accent/60 mobile:rounded-[26px]"
        style={popoverTheme}
      >
        {target && (
          <div className="flex items-center gap-3 border-b border-border py-1.5 pl-4 pr-1.5 mobile:pl-5">
            <TargetIcon className="h-[18px] w-[18px] shrink-0 text-accent-text" strokeWidth={2.25} />
            <div className="min-w-0 flex-1 text-[13px] leading-[18px]">
              <p className="truncate font-semibold text-accent-text">
                {target.kind === "edit" ? t("detail.comments.editing") : t("detail.comments.replyingTo", { name: target.comment.authorName })}
              </p>
              <p className="truncate text-text/75">{inOneLine(target.comment.text)}</p>
            </div>
            <button
              type="button"
              onClick={onCancelTarget}
              aria-label={t("common.cancel")}
              title={t("common.cancel")}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-muted transition-colors hover:bg-text/8 hover:text-text mobile:h-10 mobile:w-10"
            >
              <X className="h-4 w-4" strokeWidth={2.25} />
            </button>
          </div>
        )}
        <div className="relative">
          <textarea
            ref={fieldRef}
            value={text}
            onChange={(event) => onChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || event.keyCode === 229) return;
              // Enter sends, Shift+Enter breaks the line - the shape every comment box has. Without
              // it the only way to send is a mouse trip to a corner of the field.
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                if (canSubmit) onSubmit();
              } else if (event.key === "Escape" && target) onCancelTarget();
            }}
            rows={1}
            placeholder={t(target?.kind === "reply" ? "detail.comments.replyPlaceholder" : "detail.comments.placeholder")}
            className="no-scrollbar block max-h-48 w-full resize-none bg-transparent py-[11px] pl-4 pr-14 text-sm leading-5 text-text outline-hidden placeholder:text-muted mobile:py-[15px] mobile:pl-5 mobile:text-[15px]"
          />
          <button
            type="submit"
            disabled={!canSubmit}
            aria-label={submitLabel}
            title={submitLabel}
            className={cn(
              "absolute bottom-[5px] right-[5px] flex h-8 w-8 items-center justify-center rounded-full transition-colors mobile:h-10 mobile:w-10",
              canSubmit ? "bg-accent text-accent-fg hover:brightness-110" : "text-muted",
            )}
          >
            <Send className="h-4 w-4 mobile:h-[18px] mobile:w-[18px]" strokeWidth={2.25} />
          </button>
        </div>
      </div>
    </form>
  );
}
