import { invoke } from "@tauri-apps/api/core";
import { executeCommand } from "../../core";
import type { SessionSummary } from "../session";
import { sessionOnBranch, type Worktree } from "./branchSession";
import { fixPrompt, type Job, type JobDetail, type JobLog } from "./checks";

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

/** For a failed job whose log isn't on screen: reads it, then hands it over like the checks tab does. */
export async function fixJob(fix: {
  repo: string;
  project: string;
  pull: { number: number; title: string; head: string };
  workflow: string;
  job: Job;
}) {
  const [detail, log] = await Promise.all([
    invoke<JobDetail>("github_job", { repo: fix.repo, id: fix.job.id }),
    invoke<JobLog | null>("github_job_log", { repo: fix.repo, id: fix.job.id }).catch(() => null),
  ]);
  await fixWithClaude({
    project: fix.project,
    branch: fix.pull.head,
    number: fix.pull.number,
    message: fixPrompt({
      number: fix.pull.number,
      title: fix.pull.title,
      branch: fix.pull.head,
      workflow: fix.workflow,
      job: fix.job,
      detail,
      log,
    }),
  });
}
