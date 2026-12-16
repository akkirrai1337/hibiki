// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useLayoutEffect } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { SourceInfo } from "@shared/types";

vi.mock("react-i18next", () => ({
  initReactI18next: { type: "3rdParty", init: () => {} },
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: "en" } }),
}));
const comments = vi.hoisted(() => ({
  list: vi.fn(async (_source: string, { parentId, offset }: { parentId?: string; offset?: number }) =>
    parentId || offset ? [] : [
      { id: "1", authorId: "me", authorName: "Me", text: "Mine", createdAt: 0 },
      { id: "2", authorId: "other", authorName: "Other", text: "Theirs\n[спойлер]the end[/спойлер]", createdAt: 0 },
    ]),
  post: vi.fn(async () => {}),
  edit: vi.fn(async () => {}),
}));
vi.mock("@/lib/hibiki", () => ({ hibiki: { sources: { comments, account: { get: async () => ({ id: "me", name: "Me" }) } } } }));
vi.mock("@/components/SignInPrompt", () => ({ useSignInPrompt: () => () => {} }));

import { CommentsSection } from "./CommentsSection";

let scrolled: (atComments: boolean) => void;
beforeEach(() => {
  vi.clearAllMocks();
  Element.prototype.scrollIntoView = () => {};
  vi.stubGlobal("CSS", { escape: (value: string) => value });
  vi.stubGlobal("IntersectionObserver", class {
    constructor(callback: (entries: Array<{ isIntersecting: boolean }>) => void) { scrolled = (isIntersecting) => act(() => callback([{ isIntersecting }])); }
    observe() {}
    disconnect() {}
  });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const field = () => screen.queryByRole("textbox") as HTMLTextAreaElement | null;
async function open(onFieldShown = vi.fn()) {
  const source = { id: "s", capabilities: ["COMMENTS", "ACCOUNT"] } as unknown as SourceInfo;
  render(<QueryClientProvider client={new QueryClient()}><CommentsSection source={source} animeId="a" onFieldShown={onFieldShown} /></QueryClientProvider>);
  await screen.findByText("detail.comments.edit");
  return onFieldShown;
}

it("the field comes with the comments, goes with them, and keeps what was written", async () => {
  const onFieldShown = await open();
  expect(field()).toBeNull();
  scrolled(true);
  expect(onFieldShown).toHaveBeenLastCalledWith(true);
  fireEvent.change(field()!, { target: { value: "half" } });
  scrolled(false);
  expect(onFieldShown).toHaveBeenLastCalledWith(false);
  await waitFor(() => expect(field()).toBeNull());
  scrolled(true);
  expect(field()!.value).toBe("half");
});

it("answers and edits in the same field, without losing the comment being written", async () => {
  await open();
  scrolled(true);
  fireEvent.change(field()!, { target: { value: "half" } });

  fireEvent.click(screen.getAllByText("detail.comments.reply")[1]);
  expect(field()!.value).toBe("");
  expect(document.activeElement).toBe(field());
  // What is being answered stands over the field, its spoiler still closed.
  expect(document.querySelector("[data-comment-bar]")!.textContent).toMatch(/Theirs \[.+\]/);
  expect(document.querySelector("[data-comment-bar]")!.textContent).not.toContain("the end");
  fireEvent.change(field()!, { target: { value: "answer" } });
  fireEvent.keyDown(field()!, { key: "Enter" });
  await waitFor(() => expect(comments.post).toHaveBeenCalledWith("s", { animeId: "a", text: "answer", parentId: "2" }));
  await waitFor(() => expect(field()!.value).toBe("half"));

  fireEvent.click(screen.getByText("detail.comments.edit"));
  expect(field()!.value).toBe("Mine");
  fireEvent.change(field()!, { target: { value: "Mine, better" } });
  fireEvent.keyDown(field()!, { key: "Enter" });
  await waitFor(() => expect(comments.edit).toHaveBeenCalledWith("s", { commentId: "1", text: "Mine, better" }));
  await waitFor(() => expect(field()!.value).toBe("half"));

  fireEvent.keyDown(field()!, { key: "Enter" });
  await waitFor(() => expect(comments.post).toHaveBeenLastCalledWith("s", { animeId: "a", text: "half", parentId: null }));
});

it("builds already loaded comments a render after the first when asked to, and at once otherwise", async () => {
  const source = { id: "s", capabilities: ["COMMENTS"] } as unknown as SourceInfo;
  const client = new QueryClient();
  client.setQueryData(["comments", "s", "a", "thread", null], { pages: [await comments.list("s", {})], pageParams: [0] });
  const firstCommit = (deferList: boolean) => {
    let articles = -1;
    // A layout effect of a sibling after the section: sees the section's first commit, before anything later.
    function Probe() {
      useLayoutEffect(() => { if (articles < 0) articles = document.querySelectorAll("article").length; });
      return null;
    }
    const view = render(<QueryClientProvider client={client}><CommentsSection source={source} animeId="a" deferList={deferList} /><Probe /></QueryClientProvider>);
    return { articles: () => articles, view };
  };
  const now = firstCommit(false);
  expect(now.articles()).toBe(2);
  now.view.unmount();
  const later = firstCommit(true);
  expect(later.articles()).toBe(0);
  await waitFor(() => expect(document.querySelectorAll("article")).toHaveLength(2));
});
