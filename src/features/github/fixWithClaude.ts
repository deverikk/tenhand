import { executeCommand } from "../../core";
import type { SessionSummary } from "../session";
import { sessionOnBranch, type Worktree } from "./branchSession";

/**
 * Opens the session on the pull request's branch with the message in its box, or a new session
 * that checks the branch out in its own worktree. Nothing is sent until you press Enter.
 */
export async function fixWithClaude(fix: { project: string; branch: string; number: number; message: string }) {
  const [worktrees, sessions] = await Promise.all([
    executeCommand<Worktree[]>("project.listWorktrees", { repo: fix.project }).catch(() => []),
    executeCommand<SessionSummary[]>("session.list"),
  ]);
  const session = sessionOnBranch(fix.branch, worktrees, sessions);
  if (session) {
    await executeCommand("session.show", { sessionId: session.id });
    await executeCommand("session.draft", { text: fix.message });
    return;
  }
  await executeCommand("session.onBranch", {
    title: `Fix CI on #${fix.number}`,
    branch: fix.branch,
    project: fix.project,
    draft: fix.message,
  });
}
