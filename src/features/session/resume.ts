import { executeCommand } from "../../core";
import type { StartSession } from "./feature";
import { isSessionMode } from "./modes";
import type { Attachment } from "./protocol";
import { isPaused, runs } from "./runs";
import { RESUME_PROMPT } from "./waits";

// A request sent right at the reset can still be turned down.
const AFTER_RESET = 5_000;
const CHECK_EVERY = 10_000;

const starts = new Map<string, StartSession>();

export const rememberStart = (start: StartSession) => void starts.set(start.sessionId, start);

/** Keeps a setting changed while Claude works for the session's next turn. */
export function rememberSettings(sessionId: string, changes: Pick<StartSession, "model" | "effort">) {
  const start = starts.get(sessionId);
  if (start) starts.set(sessionId, { ...start, ...changes });
}

/** Carries a stopped turn on from the same point, with the settings it last ran with. */
export function resumeSession(sessionId: string, changes: Partial<StartSession> = {}) {
  runs.resume(sessionId);
  return startAgain(sessionId, RESUME_PROMPT, changes);
}

/** Sends a message to a session that isn't running, with the settings it last ran with. */
export function sendTurn(sessionId: string, prompt: string, attachments: Attachment[]) {
  runs.begin(sessionId, prompt, null, attachments);
  return startAgain(sessionId, prompt, { attachments });
}

async function startAgain(sessionId: string, prompt: string, changes: Partial<StartSession> = {}) {
  const run = runs.get(sessionId);
  const start = starts.get(sessionId);
  try {
    await executeCommand("session.start", {
      sessionId,
      cwd: start?.cwd ?? run?.folder ?? null,
      prompt,
      resume: true,
      permissionMode: run?.mode && isSessionMode(run.mode) ? run.mode : start?.permissionMode,
      model: start?.model,
      effort: start?.effort,
      ...changes,
    } satisfies StartSession);
  } catch (error) {
    runs.fail(sessionId, String(error));
  }
}

/** Starts sessions again once the plan limit they wait for has reset. */
export function resumeAfterLimits() {
  const timer = setInterval(() => {
    for (const id of runs.ids()) {
      const run = runs.get(id);
      if (isPaused(run) && run!.wait!.kind === "limit" && run!.wait!.until + AFTER_RESET <= Date.now()) {
        void resumeSession(id);
      }
    }
  }, CHECK_EVERY);
  return () => clearInterval(timer);
}
