import { executeCommand } from "../../core";
import type { OpenedSession, StartSession } from "./feature";
import type { SessionMode } from "./protocol";
import { sendTurn } from "./resume";
import { runs } from "./runs";
import { reached } from "./spending";
import { loadTranscript } from "./transcript";

/** Sends a message to a session that isn't on screen, also one from before Tenhand was last closed. */
export async function tellSession(
  sessionId: string,
  prompt: string,
  mode: SessionMode | null = null,
  fixing?: StartSession["fixing"],
) {
  const session = await executeCommand<OpenedSession>("session.open", { sessionId });
  if (session.worktreeGone) throw new Error("Its worktree isn't there anymore.");
  if (reached(session.options.limit, session.costUsd)) throw new Error("It has reached its spending limit.");
  await loadTranscript(sessionId, session);
  if (runs.running(sessionId)) throw new Error("The agent is still working.");
  await sendTurn(sessionId, prompt, [], {
    cwd: session.folder,
    model: session.model ?? undefined,
    effort: session.effort ?? undefined,
    ...(fixing && { fixing }),
    ...(mode && !runs.get(sessionId)?.mode ? { permissionMode: mode } : {}),
  });
  const last = runs.get(sessionId)?.turns.at(-1);
  if (last?.status === "failed") throw new Error(last.detail || "Claude Code could not start this reply.");
}
