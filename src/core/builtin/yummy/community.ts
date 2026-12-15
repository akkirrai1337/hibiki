// Comments and reviews. Reading is public; writing needs the account.
import type { CommentSort, SourceComment, SourceReview } from "@shared/types";
import type { SourceContext } from "../types";
import { avatarOf } from "./account";
import { callApi, requireAccount, text } from "./api";

type Avatars = Parameters<typeof avatarOf>[0];

interface YummyComment {
  id: number;
  user_id?: number | null;
  name?: string | null;
  avatars?: Avatars;
  text?: string | null;
  time?: number | null;
  likes?: number | null;
  dislikes?: number | null;
  vote?: number | null;
  children_count?: number | null;
  parent_id?: number | null;
  deleted_at?: number | string | null;
}

const toComment = (item: YummyComment): SourceComment => ({
  id: String(item.id),
  authorId: item.user_id ? String(item.user_id) : null,
  authorName: text(item.name) ?? "",
  authorAvatarUrl: avatarOf(item.avatars),
  text: item.text ?? "",
  createdAt: (item.time ?? 0) * 1000,
  likes: item.likes ?? 0,
  dislikes: item.dislikes ?? 0,
  // Absent while signed out, which is not "voted nothing".
  viewerVote: item.vote === undefined || item.vote === null ? null : Number(item.vote),
  replyCount: item.children_count ?? 0,
  parentId: item.parent_id ? String(item.parent_id) : null,
});

export async function listComments(context: SourceContext, request: { animeId: string; parentId?: string | null; offset?: number; sort?: CommentSort }): Promise<SourceComment[]> {
  const skip = request.offset ?? 0;
  const path = request.parentId
    ? `/comments/${encodeURIComponent(request.parentId)}/children?skip=${skip}`
    : `/comments/anime/${encodeURIComponent(request.animeId)}?skip=${skip}&sort=${request.sort ?? "new"}`;
  const answer = await callApi<{ comments?: YummyComment[] | null } | YummyComment[] | null>(context, "GET", path);
  const items = Array.isArray(answer) ? answer : answer?.comments ?? [];
  // Replies arrive all at once, newest first; they are read as a conversation, from the first one.
  const ordered = request.parentId ? [...items].reverse() : items;
  return ordered.filter((item) => item && !item.deleted_at).map(toComment);
}

/** 1 to like, -1 to dislike, 0 to take the vote back. */
export async function voteComment(context: SourceContext, request: { commentId: string; vote: number }): Promise<boolean> {
  requireAccount(context);
  const path = `/comments/${encodeURIComponent(request.commentId)}/vote`;
  if (request.vote === 0) await callApi(context, "DELETE", path);
  else await callApi(context, "PUT", path, { action: request.vote > 0 ? 1 : -1 });
  return true;
}

export async function postComment(context: SourceContext, request: { animeId: string; text: string; parentId?: string | null }): Promise<SourceComment> {
  requireAccount(context);
  const created = await callApi<Partial<YummyComment> | null>(context, "POST", `/comments/anime/${encodeURIComponent(request.animeId)}`, {
    text: request.text,
    ...(request.parentId ? { parent_id: Number(request.parentId) } : {}),
  });
  return {
    ...toComment({ ...created, id: created?.id ?? 0 }),
    id: created?.id === undefined ? "" : String(created.id),
    text: created?.text || request.text,
    createdAt: created?.time ? created.time * 1000 : Date.now(),
    viewerVote: 0,
    parentId: request.parentId ?? null,
  };
}

export async function editComment(context: SourceContext, request: { commentId: string; text: string }): Promise<boolean> {
  requireAccount(context);
  await callApi(context, "PATCH", `/comments/${encodeURIComponent(request.commentId)}`, { text: request.text });
  return true;
}

export async function deleteComment(context: SourceContext, request: { commentId: string }): Promise<boolean> {
  requireAccount(context);
  await callApi(context, "DELETE", `/comments/${encodeURIComponent(request.commentId)}`);
  return true;
}

interface YummyReview {
  review_id: number;
  nickname?: string | null;
  author?: string | null;
  avatar?: Avatars;
  text_html?: string | null;
  text_preview?: string | null;
  create_date?: number | null;
  rating?: { average?: number | null } | null;
  total_likes?: number | null;
}

export async function listReviews(context: SourceContext, request: { animeId: string }): Promise<SourceReview[]> {
  const answer = await callApi<{ reviews?: YummyReview[] | null } | null>(context, "GET", `/anime/${encodeURIComponent(request.animeId)}/reviews`);
  return (answer?.reviews ?? []).map((item) => ({
    id: String(item.review_id),
    authorName: text(item.nickname) ?? text(item.author) ?? "",
    authorAvatarUrl: avatarOf(item.avatar),
    text: item.text_html || item.text_preview || "",
    createdAt: (item.create_date ?? 0) * 1000,
    rating: item.rating?.average ?? null,
    likes: item.total_likes ?? 0,
  }));
}

export async function postReview(context: SourceContext, request: { animeId: string; text: string; rating?: number | null }): Promise<SourceReview> {
  requireAccount(context);
  const created = await callApi<{ review_id?: number } | null>(context, "POST", "/reviews", {
    anime_id: Number(request.animeId),
    text: request.text,
    commentable: true,
    rating: { average: request.rating ?? 0, category: [] },
  });
  return { id: created?.review_id === undefined ? "" : String(created.review_id), authorName: "", authorAvatarUrl: null, text: request.text, createdAt: Date.now(), rating: request.rating ?? null, likes: 0 };
}
