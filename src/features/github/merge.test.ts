import { describe, expect, it } from "vitest";
import type { CheckState, PullChecks } from "./checks";
import {
  boxOf,
  canUpdate,
  commitTitle,
  firstFailed,
  isSettling,
  methodDetail,
  outcomeLines,
  pickMethod,
  updatedLines,
  type MergeState,
  type Methods,
} from "./merge";

const methods: Methods = {
  merge: true,
  squash: true,
  rebase: false,
  autoMerge: true,
  deletesBranch: false,
  preferred: "merge",
};

const state = (changes: Partial<MergeState> = {}): MergeState => ({
  id: "PR_1",
  state: "OPEN",
  draft: false,
  canEdit: true,
  mergeable: "MERGEABLE",
  status: "CLEAN",
  reviewDecision: null,
  approvedBy: [],
  changesRequestedBy: [],
  waitingOn: [],
  head: "feat/search",
  headOwner: "deverikk",
  headSha: "abc",
  base: "main",
  sameRepo: true,
  behindBy: 0,
  autoMerge: null,
  methods,
  ...changes,
});

const checks = (...states: [string, CheckState, boolean?][]): PullChecks => ({
  sha: "abc",
  workflows: [
    {
      name: "CI",
      runId: 1,
      event: "push",
      jobs: states.map(([name, jobState, required], id) => ({
        id,
        name,
        state: jobState,
        startedAt: null,
        completedAt: null,
        url: null,
        required: required ?? false,
      })),
    },
  ],
});

describe("the merge box", () => {
  it("is green only when the pull request can really merge", () => {
    const box = boxOf(
      state({ approvedBy: ["mira"] }),
      checks(["lint", "passed"], ["test", "passed"], ["x", "skipped"]),
    );
    expect(box).toMatchObject({ tone: "ok", title: "Ready to merge", primary: "merge", canMerge: true });
    expect(box?.rows).toEqual([
      { mark: "ok", text: "All 2 checks passed" },
      { mark: "ok", text: "No conflicts with main" },
      { mark: "ok", text: "Approved by mira" },
      { mark: "ok", text: "Up to date with main" },
    ]);
  });

  it("names the blocker and offers what removes it", () => {
    const failed = boxOf(state({ status: "BLOCKED" }), checks(["lint", "passed"], ["test / windows", "failed"]));
    expect(failed).toMatchObject({ tone: "bad", title: "Can't merge yet", primary: "fix", canMerge: false });
    expect(failed?.rows[0]).toEqual({ mark: "bad", text: "1 check failed", detail: "test / windows" });
    const optional = boxOf(state({ status: "UNSTABLE" }), checks(["docs", "failed"]));
    expect(optional).toMatchObject({ title: "1 check failed", primary: "fix", canMerge: true });

    expect(boxOf(state({ mergeable: "CONFLICTING", status: "DIRTY" }), undefined)).toMatchObject({
      tone: "bad",
      title: "Conflicts with main",
      primary: "none",
    });
    expect(boxOf(state({ changesRequestedBy: ["mira"], status: "BLOCKED" }), undefined)).toMatchObject({
      tone: "warn",
      title: "Changes requested",
    });
    expect(boxOf(state({ changesRequestedBy: ["mira"], status: "BLOCKED" }), undefined, 2)).toMatchObject({
      primary: "threads",
      rows: expect.arrayContaining([{ mark: "wait", text: "2 open review threads" }]),
    });
    expect(boxOf(state({ status: "BEHIND", behindBy: 4 }), undefined)).toMatchObject({
      tone: "warn",
      title: "Behind main by 4 commits",
      primary: "update",
      canMerge: false,
    });
    expect(boxOf(state({ draft: true, status: "DRAFT" }), undefined)).toMatchObject({
      title: "Reviewers aren't told yet",
      canMerge: false,
    });
  });

  it("waits in grey, offering to merge when ready", () => {
    const waiting = boxOf(
      state({ status: "BLOCKED", waitingOn: ["mira"] }),
      checks(["lint", "passed"], ["test", "running"]),
    );
    expect(waiting).toMatchObject({ tone: "wait", title: "Waiting for checks", primary: "autoMerge" });
    expect(waiting?.rows).toContainEqual({ mark: "run", text: "1 of 2 checks done" });
    expect(waiting?.rows).toContainEqual({ mark: "wait", text: "Review from mira", detail: "waiting" });
    expect(isSettling(waiting)).toBe(true);
    const noAuto = { ...methods, autoMerge: false };
    expect(boxOf(state({ methods: noAuto }), checks(["test", "queued"]))?.primary).toBe("none");
    expect(boxOf(state({ autoMerge: "squash" }), checks(["test", "running"]))).toMatchObject({
      title: "Merges when ready",
      primary: "cancelAutoMerge",
    });
    expect(boxOf(state({ status: "BLOCKED", reviewDecision: "REVIEW_REQUIRED" }), undefined)?.title).toBe(
      "Waiting for review",
    );
    const unknown = boxOf(state({ mergeable: "UNKNOWN", status: "UNKNOWN" }), undefined);
    expect(unknown).toMatchObject({ title: "Checking whether it can merge", checking: true });
    expect(isSettling(boxOf(state(), undefined))).toBe(false);
  });

  it("shows nothing once the pull request is merged or closed", () => {
    expect(boxOf(state({ state: "MERGED" }), undefined)).toBeNull();
    expect(boxOf(state({ state: "CLOSED" }), undefined)).toBeNull();
  });

  it("prefers a failed job the repo requires", () => {
    expect(firstFailed(checks(["docs", "failed"], ["test", "failed", true]))?.job.name).toBe("test");
    expect(firstFailed(checks(["docs", "passed"]))).toBeUndefined();
  });
});

describe("merging", () => {
  it("remembers your pick when the repo still allows it", () => {
    expect(pickMethod(methods, "squash")).toBe("squash");
    expect(pickMethod(methods, "rebase")).toBe("merge");
    expect(pickMethod({ ...methods, merge: false }, null)).toBe("squash");
  });

  it("suggests the commit title GitHub would", () => {
    const pull = { number: 109, title: "feat(notifications): sounds per event" };
    expect(commitTitle("squash", pull, state())).toBe("feat(notifications): sounds per event (#109)");
    expect(commitTitle("merge", pull, state())).toBe("Merge pull request #109 from deverikk/feat/search");
    expect(commitTitle("rebase", pull, state())).toBe("");
    expect(methodDetail("merge", 3, "main")).toBe("Keeps all 3 commits");
    expect(methodDetail("rebase", 1, "main")).toBe("Puts the commit on top of main");
  });

  it("says what was removed and what was kept", () => {
    const tidy = outcomeLines({
      number: 109,
      base: "main",
      remote: "deleted",
      cleanUp: { removedWorktree: "C:\\w\\x", keptWorktree: null, deletedBranch: true, keptBranch: null },
    });
    expect(tidy).toEqual({
      title: "Merged #109 into main",
      done: "Branch deleted · worktree removed · local branch deleted",
      kept: [],
    });
    const kept = outcomeLines({
      number: 1,
      base: "main",
      remote: "kept",
      remoteError: "Reference is protected",
      cleanUp: {
        removedWorktree: null,
        keptWorktree: "1 uncommitted file",
        deletedBranch: false,
        keptBranch: "Its worktree is still there.",
      },
    });
    expect(kept.done).toBeNull();
    expect(kept.kept).toEqual(["Branch on GitHub kept: reference is protected", "Worktree kept: 1 uncommitted file"]);
  });
});

describe("updating the branch", () => {
  it("is offered when behind and it would go in cleanly", () => {
    expect(canUpdate(state({ behindBy: 3 }))).toBe(true);
    expect(canUpdate(state({ status: "BEHIND", behindBy: null }))).toBe(true);
    expect(canUpdate(state({ behindBy: 0 }))).toBe(false);
    expect(canUpdate(state({ behindBy: 3, mergeable: "CONFLICTING" }))).toBe(false);
    expect(canUpdate(state({ behindBy: 3, state: "MERGED" }))).toBe(false);
  });

  it("says whether your copy followed", () => {
    const pulled = { path: "C:/wt/search", moved: true, kept: null };
    expect(updatedLines({ base: "main", rebase: false, pulled })).toEqual({
      title: "Brought main in",
      detail: "worktree updated",
    });
    expect(updatedLines({ base: "main", rebase: true, pulled: { ...pulled, path: null } }).detail).toBe(
      "local branch updated",
    );
    expect(
      updatedLines({
        base: "main",
        rebase: true,
        pulled: { path: "C:/wt", moved: false, kept: "Uncommitted changes touch the same files." },
      }),
    ).toEqual({
      title: "Rebased on main",
      detail: "Your copy wasn't updated: uncommitted changes touch the same files.",
    });
    expect(updatedLines({ base: "main", rebase: false, pulled: null }).detail).toBeNull();
  });

  it("lists the files a dry-run merge stopped on in place of the conflict row", () => {
    const conflicting = state({ mergeable: "CONFLICTING", status: "DIRTY" });
    const files = [
      { path: "src/features/terminal/TerminalPane.tsx", hunks: 2, kind: "contents" },
      { path: "src-tauri/src/pty.rs", hunks: 1, kind: "contents" },
      { path: "docs/old.md", hunks: 0, kind: "modify/delete" },
    ];
    expect(boxOf(conflicting, undefined, 0, files)?.rows).toEqual([
      { mark: "bad", text: "TerminalPane.tsx", tip: files[0].path, mono: true, detail: "2 conflicts" },
      { mark: "bad", text: "pty.rs", tip: files[1].path, mono: true, detail: "1 conflict" },
      { mark: "bad", text: "old.md", tip: files[2].path, mono: true, detail: "deleted on one side" },
    ]);
    expect(boxOf(conflicting, undefined, 0, [])?.rows).toContainEqual({ mark: "bad", text: "Conflicts with main" });
    expect(boxOf(state(), undefined, 0, files)?.rows.some((row) => row.mono)).toBe(false);
  });

  it("offers Claude the conflicts, then follows the resolution in the worktree", () => {
    const conflicting = state({ mergeable: "CONFLICTING", status: "DIRTY", head: "feat/terminal" });
    const files = [{ path: "src/a.ts", hunks: 2, kind: "contents" }];
    expect(boxOf(conflicting, undefined, 0, files)?.primary).toBe("resolve");
    expect(boxOf(conflicting, undefined, 0, [])?.primary).toBe("none");

    const going = boxOf(conflicting, undefined, 0, files, {
      committed: false,
      tree: "t",
      files: [
        { ...files[0], resolved: true },
        { path: "b.rs", hunks: 1, kind: "contents", resolved: false },
      ],
    });
    expect(going).toMatchObject({ tone: "wait", title: "Resolving conflicts", primary: "reviewResolution" });
    expect(going?.rows.map((row) => [row.mark, row.text, row.detail])).toEqual([
      ["ok", "a.ts", "resolved"],
      ["bad", "b.rs", "1 conflict"],
      ["wait", "1 file still conflicted", undefined],
    ]);

    const done = boxOf(conflicting, undefined, 0, files, {
      committed: true,
      tree: "t",
      files: [{ ...files[0], resolved: true }],
    });
    expect(done).toMatchObject({ tone: "warn", title: "Resolved locally", primary: "push", canMerge: false });
    expect(done?.rows.at(-1)?.text).toBe("Committed in the worktree · not pushed to feat/terminal");
  });
});
