import type { Turn } from "./messages";

/** Where the conversation goes on when a turn and all after it are replaced. */
export type Replace =
  | { kind: "here"; resumeAt: string; later: number }
  /** Nothing comes before the first message, so a changed one needs a conversation of its own. */
  | { kind: "newSession"; later: number }
  | { kind: "no"; reason: string };

export function replaceFrom(turns: readonly Pick<Turn, "id" | "lastUuid">[], turnId: string): Replace {
  const index = turns.findIndex(({ id }) => id === turnId);
  if (index < 0) return { kind: "no", reason: "This message isn't in the chat anymore." };
  const later = turns.length - index - 1;
  if (index === 0) return { kind: "newSession", later };
  const resumeAt = turns[index - 1].lastUuid;
  if (!resumeAt) return { kind: "no", reason: "Couldn't find where the earlier reply ends." };
  return { kind: "here", resumeAt, later };
}

export function replaceNote(replace: Replace): string {
  if (replace.kind === "no") return replace.reason;
  if (replace.kind === "newSession") return "Goes to a new session. This one stays as it is.";
  if (!replace.later) return "";
  return `Replaces ${replace.later} later ${replace.later === 1 ? "message" : "messages"}`;
}

/** What can be done with the last turn once it ended early. */
export type GoOn = "stopped" | "failed" | "neverStarted";

export function goOnAfter(turn: Turn | undefined, hasHistory: boolean): GoOn | null {
  if (turn?.status !== "stopped" && turn?.status !== "failed") return null;
  if (!hasHistory) return turn.status === "failed" ? "neverStarted" : null;
  return turn.status;
}
