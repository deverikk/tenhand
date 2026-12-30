import { askHistory, newestPart } from "./earlier";
import type { OpenedSession } from "./feature";
import type { HistoryPart, SavedSubagent } from "./protocol";
import { runs } from "./runs";
import { outlinedTurns, savedTurns } from "./subagents";
import { cutOffFailure } from "./waits";

export function restoreTurns(
  sessionId: string,
  session: OpenedSession | null,
  history: HistoryPart & { subagents?: SavedSubagent[] },
) {
  const { messages, subagents, earlier } = history;
  const cwd = session?.cwd ?? "";
  const notices = earlier?.notices;
  const newest = savedTurns({ messages, subagents, notices }, cwd, session?.outcome ?? null, session?.resumeAt);
  const outlined = earlier?.outline ? outlinedTurns(earlier.outline, notices ?? [], cwd) : [];
  const turns = [...outlined, ...newest];
  const cutOff = turns.length && !session?.worktreeGone ? session?.cutOff : null;
  const elsewhere = session?.startFolder ? { start: session.startFolder, work: session.cwd } : null;
  runs.restore(
    sessionId,
    turns,
    messages.length > 0,
    cutOff ? cutOffFailure(cutOff) : null,
    earlier && outlined.length
      ? { cursor: earlier.cursor, turns: outlined.length, cwd, notices: notices ?? [], state: "idle" }
      : null,
    elsewhere,
  );
  return turns;
}

/**
 * A session that goes on while it isn't on screen must already hold its history, or the session view would show only
 * the new turn. What came long before is there in outline.
 */
export async function loadTranscript(sessionId: string, session: OpenedSession) {
  if (runs.get(sessionId)?.turns.length) return;
  const history = await askHistory(newestPart(sessionId, session));
  if (!runs.get(sessionId)?.turns.length) restoreTurns(sessionId, session, history);
}
