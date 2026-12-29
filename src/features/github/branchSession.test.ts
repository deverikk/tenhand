import { describe, expect, it } from "vitest";
import type { SessionSummary } from "../session";
import { sessionOnBranch } from "./branchSession";

const session = (id: string, folder: string | null, worktree: string | null, updatedAt: number): SessionSummary => ({
  id,
  title: null,
  folder,
  worktree,
  branch: null,
  parent: null,
  port: null,
  outcome: null,
  limitReached: false,
  onBoard: false,
  pinned: false,
  unread: false,
  group: null,
  archivedAt: null,
  pickedUpAt: null,
  createdAt: 0,
  updatedAt,
  costUsd: 0,
});

describe("sessionOnBranch", () => {
  const worktrees = [
    { path: "C:\\work\\app", branch: "main", missing: false },
    { path: "C:\\work\\app-wt\\search", branch: "feat/search", missing: false },
    { path: "C:\\work\\app-wt\\gone", branch: "feat/gone", missing: true },
  ];

  it("picks the latest session in the branch's worktree, whatever the slashes", () => {
    const sessions = [
      session("old", "C:\\work\\app", "C:/work/app-wt/search", 1),
      session("new", "C:\\work\\app", "c:\\work\\app-wt\\search\\", 5),
      session("other", "C:\\work\\app", null, 9),
    ];
    expect(sessionOnBranch("feat/search", worktrees, sessions)?.id).toBe("new");
  });

  it("uses a session in the main folder when that has the branch", () => {
    expect(sessionOnBranch("main", worktrees, [session("here", "C:\\work\\app", null, 1)])?.id).toBe("here");
  });

  it("finds nothing without a worktree on the branch", () => {
    const sessions = [session("a", "C:\\work\\app", "C:\\work\\app-wt\\gone", 1)];
    expect(sessionOnBranch("feat/gone", worktrees, sessions)).toBeUndefined();
    expect(sessionOnBranch("feat/elsewhere", worktrees, sessions)).toBeUndefined();
  });
});
