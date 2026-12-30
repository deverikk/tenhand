import { events, executeCommand } from "../../core";
import type { LoadHistory, OpenedSession } from "./feature";
import { runs } from "./runs";
import { savedTurns, type SavedHistory } from "./subagents";
import { cutOffFailure } from "./waits";

export function restoreTurns(sessionId: string, session: OpenedSession | null, history: SavedHistory) {
  const turns = savedTurns(history, session?.cwd ?? "", session?.outcome ?? null, session?.resumeAt);
  const cutOff = turns.length && !session?.worktreeGone ? session?.cutOff : null;
  const elsewhere = session?.startFolder ? { start: session.startFolder, work: session.cwd } : null;
  runs.restore(sessionId, turns, history.messages.length > 0, cutOff ? cutOffFailure(cutOff) : null, elsewhere);
  return turns;
}

/** A session that goes on while it isn't on screen must already hold its history, or the session view would show only the new turn. */
export async function loadTranscript(sessionId: string, session: OpenedSession) {
  if (runs.get(sessionId)?.turns.length) return;
  const history = await new Promise<SavedHistory>((resolve, reject) => {
    const sub = events.on("sidecar.event", ({ payload: event }) => {
      if (event.type === "session.history" && event.payload.sessionId === sessionId) {
        sub.dispose();
        resolve(event.payload);
      } else if (
        event.type === "error" &&
        typeof event.payload.command === "object" &&
        event.payload.command.type === "session.history" &&
        "sessionId" in event.payload.command &&
        event.payload.command.sessionId === sessionId
      ) {
        sub.dispose();
        reject(new Error(event.payload.message || "Couldn't load this session's messages."));
      }
    });
    executeCommand("session.loadHistory", { sessionId, cwd: session.cwd } satisfies LoadHistory).catch((error) => {
      sub.dispose();
      reject(error);
    });
  });
  if (!runs.get(sessionId)?.turns.length) restoreTurns(sessionId, session, history);
}
