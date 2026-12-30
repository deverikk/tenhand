import { relocate } from "./attachmentTray";
import { executeCommand } from "../../core";
import type { SaveWorktreeSession, StartSession } from "./feature";
import type { Attachment, EffortLevel, SessionMode } from "./protocol";
import { projectSettings } from "./projectSettings";
import { prepareWorktree } from "./prepareWorktree";
import { runs } from "./runs";
import { samePath } from "./paths";
import { sessionSettings } from "./sessionSettings";
import type { Worktree } from "./worktrees";

export interface StartInWorktree {
  sessionId: string;
  repo: string;
  branch: string;
  startFrom: string;
  prompt: string;
  attachments?: Attachment[];
  runSetupScript: boolean;
  permissionMode?: SessionMode;
  model?: string;
  effort?: EffortLevel;
  /** Works on the branch as it is instead of making a new one. */
  checkout?: boolean;
  fixing?: StartSession["fixing"];
  // Called once the worktree exists; failures after this belong to the session.
  onWorktree?(made: Worktree): void | Promise<void>;
}

export type StartInFolder = Pick<
  StartInWorktree,
  "sessionId" | "repo" | "prompt" | "permissionMode" | "model" | "effort"
>;

/** Starts a session in the project's own folder without opening it. */
export async function startInFolder({ sessionId, repo, prompt, ...chosen }: StartInFolder) {
  runs.begin(sessionId, prompt, repo);
  try {
    await projectSettings.load(repo);
    const defaults = projectSettings.of(repo);
    await sessionSettings.begin(sessionId, defaults.outputStyle);
    await executeCommand("session.start", {
      sessionId,
      cwd: repo,
      prompt,
      resume: false,
      permissionMode: chosen.permissionMode ?? defaults.permissionMode ?? undefined,
      model: chosen.model ?? defaults.model ?? undefined,
      effort: chosen.effort ?? defaults.effort ?? undefined,
    } satisfies StartSession);
  } catch (error) {
    runs.fail(sessionId, String(error));
    throw error;
  }
}

/** Starts a session in a new worktree without opening it, for work begun away from the session pane. */
export async function startInWorktree(start: StartInWorktree) {
  const { sessionId, repo, prompt } = start;
  runs.begin(sessionId, prompt, repo, start.attachments);
  try {
    await projectSettings.load(repo);
    const defaults = projectSettings.of(repo);
    const model = start.model ?? defaults.model ?? undefined;
    const effort = start.effort ?? defaults.effort ?? undefined;
    // A plan nobody is there to approve would leave a fix undone.
    const projectMode = start.fixing && defaults.permissionMode === "plan" ? null : defaults.permissionMode;
    const made = start.checkout
      ? await executeCommand<Worktree>("project.checkoutWorktree", { repo, branch: start.branch })
      : await executeCommand<Worktree>("project.createWorktree", {
          repo,
          branch: start.branch,
          startFrom: start.startFrom,
        });
    await start.onWorktree?.(made);
    const attachments =
      start.attachments && (await relocate(sessionId, start.attachments, { cwd: made.path, project: repo }));
    if (attachments) runs.setAttachments(sessionId, attachments);
    await sessionSettings.begin(sessionId, defaults.outputStyle);
    // The branch can be checked out in the project's own folder, which needs no setting up.
    const own = start.checkout && samePath(made.path, repo);
    const port = own
      ? null
      : await prepareWorktree(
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
              attachments,
              model,
              effort,
            } satisfies SaveWorktreeSession),
          { runScript: start.runSetupScript },
        );
    await executeCommand("session.start", {
      sessionId,
      cwd: repo,
      ...(!own && {
        worktree: made.path,
        worktreeBase: start.startFrom,
        worktreeBranch: made.branch,
        port: port ?? undefined,
      }),
      prompt,
      attachments,
      resume: false,
      permissionMode: start.permissionMode ?? projectMode ?? undefined,
      model,
      effort,
      ...(start.fixing && { fixing: start.fixing }),
    } satisfies StartSession);
    return made;
  } catch (error) {
    runs.fail(sessionId, String(error));
    throw error;
  }
}
