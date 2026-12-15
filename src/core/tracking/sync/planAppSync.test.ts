import { describe, expect, it } from "vitest";
import type { LibraryCategory, TrackerStatus } from "@shared/types";
import { planAppSync, type AppSyncAction, type AppSyncBase, type AppSyncLocal, type AppSyncRemote } from "./planAppSync";

function local(progress: number, category: LibraryCategory | null): AppSyncLocal {
  return { progress, category };
}

function remote(progress: number, status: TrackerStatus | null): AppSyncRemote {
  return { progress, status, score: null, updatedAt: null };
}

function base(localProgress: number, localCategory: LibraryCategory | null, remoteProgress: number, remoteStatus: TrackerStatus | null): AppSyncBase {
  return { localProgress, localCategory, remoteProgress, remoteStatus, syncedAt: 0 };
}

function push(actions: AppSyncAction[]) {
  return actions.find((action) => action.kind === "push");
}

function pull(actions: AppSyncAction[]) {
  return actions.find((action) => action.kind === "pull");
}

describe("planAppSync", () => {
  it("pushes progress when the app is ahead", () => {
    const actions = planAppSync({ local: local(8, "watching"), remote: remote(5, "watching"), base: base(5, "watching", 5, "watching") });

    expect(push(actions)).toMatchObject({ change: { progress: 8 }, reasons: ["progress"] });
    expect(pull(actions)).toBeUndefined();
  });

  it("pulls progress when the service is ahead", () => {
    const actions = planAppSync({ local: local(5, "watching"), remote: remote(8, "watching"), base: base(5, "watching", 5, "watching") });

    expect(pull(actions)).toMatchObject({ markWatchedUpTo: 8, reasons: ["progress"] });
    expect(push(actions)).toBeUndefined();
  });

  it("never pulls a lower progress", () => {
    const actions = planAppSync({ local: local(8, "watching"), remote: remote(5, "watching"), base: null });

    expect(pull(actions)).toBeUndefined();
  });

  it("pushes a category the app changed", () => {
    const actions = planAppSync({ local: local(5, "completed"), remote: remote(5, "watching"), base: base(5, "watching", 5, "watching") });

    expect(push(actions)).toMatchObject({ change: { status: "completed" }, reasons: ["status"] });
  });

  it("pulls a status the service changed when the app did not", () => {
    const actions = planAppSync({ local: local(5, "dropped"), remote: remote(5, "on_hold"), base: base(5, "dropped", 5, "dropped") });

    expect(pull(actions)).toMatchObject({ category: "on_hold", reasons: ["status"] });
    expect(push(actions)).toBeUndefined();
  });

  it("lets the app win when both sides changed and rank equally", () => {
    const actions = planAppSync({ local: local(5, "dropped"), remote: remote(5, "on_hold"), base: base(5, "watching", 5, "planned") });

    expect(push(actions)).toMatchObject({ change: { status: "dropped" } });
    expect(pull(actions)).toBeUndefined();
  });

  it("pulls a higher-priority status even when the app has one", () => {
    const actions = planAppSync({ local: local(5, "completed"), remote: remote(5, "dropped"), base: null });

    expect(pull(actions)).toMatchObject({ category: "dropped" });
    expect(push(actions)).toBeUndefined();
  });

  it("pulls a higher-priority status on a first sync", () => {
    const actions = planAppSync({ local: local(0, "watching"), remote: remote(0, "completed"), base: null });

    expect(pull(actions)).toMatchObject({ category: "completed" });
  });

  it("does nothing when the two agree", () => {
    expect(planAppSync({ local: local(5, "watching"), remote: remote(5, "watching"), base: null })).toEqual([]);
  });

  it("leaves the status alone for a favourite", () => {
    const actions = planAppSync({ local: local(5, "favorite"), remote: remote(5, "watching"), base: null });

    expect(actions.filter((action) => action.kind === "push" || action.kind === "pull")).toEqual([]);
  });

  it("pushes progress and status together in one action", () => {
    const actions = planAppSync({ local: local(8, "dropped"), remote: remote(5, "completed"), base: null });

    expect(actions).toHaveLength(1);
    expect(push(actions)).toMatchObject({ change: { progress: 8, status: "dropped" } });
  });

  it("pushes the app's status when the title is not on the service", () => {
    const actions = planAppSync({ local: local(3, "watching"), remote: null, base: null });

    expect(push(actions)).toMatchObject({ change: { progress: 3, status: "watching" } });
  });
});
