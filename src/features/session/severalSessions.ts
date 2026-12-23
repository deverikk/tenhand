import type { SessionSummary } from "./history";
import { sessionTitle } from "./history";
import { comparablePath } from "./paths";
import type { ListedWorktree } from "./worktrees";

const NAMED = 5;

export const countText = (count: number) => `${count} ${count === 1 ? "session" : "sessions"}`;

export function busyBody(busy: SessionSummary[]) {
  return busy.length === 1
    ? `“${sessionTitle(busy[0])}” is still working. Archiving doesn't stop it; it would go on out of sight.`
    : `${busy.length} of them are still working. Archiving doesn't stop them; they would go on out of sight.`;
}

/** Up to five names, and how many more there are. */
export const namedSessions = (sessions: SessionSummary[]) => ({
  names: sessions.slice(0, NAMED).map(sessionTitle),
  more: Math.max(0, sessions.length - NAMED),
});

export interface WorktreeToRemove {
  repo: string;
  path: string;
  sessionIds: string[];
}

export interface WorktreesOf {
  count: number;
  removable: WorktreeToRemove[];
  /** Why the others stay. */
  stays: string | null;
}

/** What can go together with these sessions. `trees` has the worktrees of each project folder. */
export function worktreesOf(
  deleting: SessionSummary[],
  all: SessionSummary[],
  trees: Map<string, ListedWorktree[]>,
): WorktreesOf {
  const going = new Set(deleting.map(({ id }) => id));
  const found = new Map<string, WorktreeToRemove>();
  let uncommitted = 0;
  let shared = 0;
  let kept = 0;
  for (const session of deleting) {
    if (!session.worktree || !session.folder) continue;
    const key = comparablePath(session.worktree);
    const seen = found.get(key);
    if (seen) seen.sessionIds.push(session.id);
    else found.set(key, { repo: session.folder, path: session.worktree, sessionIds: [session.id] });
  }
  const removable: WorktreeToRemove[] = [];
  let count = 0;
  for (const [key, worktree] of found) {
    const tree = trees.get(worktree.repo)?.find(({ path }) => comparablePath(path) === key);
    if (!tree || tree.main || tree.missing) continue;
    count++;
    if (all.some(({ id, worktree: used }) => !going.has(id) && used && comparablePath(used) === key)) shared++;
    else if (tree.changed) uncommitted++;
    else if (tree.locked) kept++;
    else removable.push({ ...worktree, path: tree.path });
  }
  const reason = (stays: number, one: string, several: string) =>
    stays && `${stays} ${stays === 1 ? one : several}, so ${stays === 1 ? "it stays" : "they stay"}`;
  const stays = [
    reason(uncommitted, "has changes that aren't committed", "have changes that aren't committed"),
    reason(shared, "is used by another session", "are used by other sessions"),
    reason(kept, "is marked to keep", "are marked to keep"),
  ].filter(Boolean);
  return { count, removable, stays: stays.length ? stays.join(" · ") : null };
}
