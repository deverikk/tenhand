import { executeCommand } from "../../core";
import type { StopSession } from "./feature";
import { isPaused, runs } from "./runs";

const STOP_WITHIN = 15_000;

/** Stops a session and waits until it has; false when it goes on anyway. */
export async function stopSession(sessionId: string) {
  if (isPaused(runs.get(sessionId))) runs.stopWaiting(sessionId);
  else if (runs.running(sessionId)) await executeCommand("session.stop", { sessionId } satisfies StopSession);
  const until = Date.now() + STOP_WITHIN;
  while (runs.running(sessionId)) {
    if (Date.now() > until) return false;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return true;
}
