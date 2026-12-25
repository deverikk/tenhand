import { executeCommand, ownWindow, runInMain } from "../../core";
import type { StartSession } from "./feature";
import { mirrored } from "./mirror";
import { isSessionMode } from "./modes";
import type { Attachment } from "./protocol";
import { isPaused, runs } from "./runs";
import { RESUME_PROMPT } from "./waits";

// A request sent right at the reset can still be turned down.
const AFTER_RESET = 5_000;
const CHECK_EVERY = 3_000;

const starts = new Map<string, StartSession>();

const { remember } = mirrored(
  "starts",
  { remember: (_id: string, start: StartSession) => void starts.set(_id, start) },
  ["remember"],
);
export const rememberStart = (start: StartSession) => remember(start.sessionId, start);

/** Keeps a setting changed while Claude works for the session's next turn. */
export function rememberSettings(sessionId: string, changes: Pick<StartSession, "model" | "effort">) {
  const start = starts.get(sessionId);
  if (start) starts.set(sessionId, { ...start, ...changes });
}

let fixingOf: (sessionId: string) => StartSession["fixing"] = () => undefined;

/** Asked when a stopped turn goes on, so one that fixes a pull request keeps its limits. */
export const keepFixing = (find: typeof fixingOf) => void (fixingOf = find);

/** Carries a stopped turn on from the same point, with the settings it last ran with. */
export function resumeSession(sessionId: string, changes: Partial<StartSession> = {}) {
  if (ownWindow) return runInMain<void>("session.resume", { sessionId, changes });
  runs.resume(sessionId);
  return startAgain(sessionId, RESUME_PROMPT, { fixing: fixingOf(sessionId), ...changes });
}

/** Sends a message to a session that isn't running, with the settings it last ran with. */
export function sendTurn(
  sessionId: string,
  prompt: string,
  attachments: Attachment[],
  changes: Partial<StartSession> = {},
) {
  if (ownWindow) return runInMain<void>("session.sendTurn", { sessionId, prompt, attachments, changes });
  runs.begin(sessionId, prompt, null, attachments);
  return startAgain(sessionId, prompt, { ...changes, attachments });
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

let heldBack: (sessionId: string) => boolean | Promise<boolean> = () => false;

/** Asked before a session goes on after a limit, so the board can keep its cards waiting. */
export const holdResumes = (check: typeof heldBack) => void (heldBack = check);

const limitIsOver = (id: string) => {
  const run = runs.get(id);
  return isPaused(run) && run?.wait?.kind === "limit" && run.wait.until + AFTER_RESET <= Date.now();
};

async function resumeNext() {
  for (const id of runs.ids().filter(limitIsOver)) {
    const held = await heldBack(id);
    if (!limitIsOver(id)) continue;
    if (!held) return void resumeSession(id);
    runs.holdWait(id, true);
  }
}

/** Starts sessions again once the plan limit they wait for has reset, one at a time. */
export function resumeAfterLimits() {
  let looking = false;
  const timer = setInterval(() => {
    if (looking) return;
    looking = true;
    resumeNext()
      .catch((error: unknown) => console.error("[session] could not go on after a limit", error))
      .finally(() => (looking = false));
  }, CHECK_EVERY);
  return () => clearInterval(timer);
}
