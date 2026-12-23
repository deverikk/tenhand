import { executeCommand } from "../../core";
import type { SaveWorktreeSession, StartSession } from "./feature";
import type { EffortLevel, SessionMode } from "./protocol";
import { prepareWorktree } from "./prepareWorktree";
import { runs } from "./runs";
import type { Worktree } from "./worktrees";

export interface StartInWorktree {
  sessionId: string;
  repo: string;
  branch: string;
  startFrom: string;
  prompt: string;
  runSetupScript: boolean;
  permissionMode?: SessionMode;
  model?: string;
  effort?: EffortLevel;
  // Called once the worktree exists; failures after this belong to the session.
  onWorktree?(made: Worktree): void | Promise<void>;
}

/** Starts a session in a new worktree without opening it, for work begun away from the session pane. */
export async function startInWorktree(start: StartInWorktree) {
  const { sessionId, repo, prompt, model, effort } = start;
  runs.begin(sessionId, prompt, repo);
  try {
    const made = await executeCommand<Worktree>("project.createWorktree", {
      repo,
      branch: start.branch,
      startFrom: start.startFrom,
    });
    await start.onWorktree?.(made);
    const port = await prepareWorktree(
      sessionId,
      repo,
      made,
      (port) =>
        executeCommand("session.saveWorktree", {
          sessionId,
          folder: repo,
          worktree: made.path,
          worktreeBase: start.startFrom,
          worktreeBranch: made.branch,
          port,
          prompt,
          model,
          effort,
        } satisfies SaveWorktreeSession),
      { runScript: start.runSetupScript },
    );
    await executeCommand("session.start", {
      sessionId,
      cwd: repo,
      worktree: made.path,
      worktreeBase: start.startFrom,
      worktreeBranch: made.branch,
      port: port ?? undefined,
      prompt,
      resume: false,
      permissionMode: start.permissionMode,
      model,
      effort,
    } satisfies StartSession);
    return made;
  } catch (error) {
    runs.fail(sessionId, String(error));
    throw error;
  }
}
