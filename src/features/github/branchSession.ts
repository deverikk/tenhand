import type { SessionSummary } from "../session";

export interface Worktree {
  path: string;
  branch: string | null;
  missing: boolean;
}

const samePath = (a: string | null, b: string) =>
  !!a &&
  a.replaceAll("\\", "/").replace(/\/$/, "").toLowerCase() === b.replaceAll("\\", "/").replace(/\/$/, "").toLowerCase();

/** The latest session working in the worktree that has the branch checked out. */
export function sessionOnBranch(branch: string, worktrees: Worktree[], sessions: SessionSummary[]) {
  const tree = worktrees.find((worktree) => worktree.branch === branch && !worktree.missing);
  if (!tree) return undefined;
  return sessions
    .filter((session) => samePath(session.worktree ?? session.folder, tree.path))
    .sort((a, b) => b.updatedAt - a.updatedAt)[0];
}
