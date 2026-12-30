import { shownPrompt } from "./linkedText";
import type { Turn } from "./messages";
import { dayMark } from "./messageTimes";
import { EDIT_TOOLS } from "./turnFiles";

/** One of the reader's own messages, as the outline of a session lists it. */
export interface Chapter {
  turnId: string;
  said: string;
  outcome: string;
  at: number | null;
  /** Set when it starts a new day. */
  day: string | null;
}

function outcomeOf(turn: Turn): string {
  if (turn.status === "running") return "Working";
  const changed = new Set(
    turn.items.flatMap((item) =>
      item.kind === "tool" && item.status === "done" && EDIT_TOOLS.has(item.name)
        ? [String(item.input?.file_path ?? item.id).toLowerCase()]
        : [],
    ),
  );
  const files = changed.size && `${changed.size} file${changed.size === 1 ? "" : "s"} changed`;
  const ending = turn.status === "failed" ? "Failed" : turn.status === "stopped" && "Stopped";
  return [ending, files].filter(Boolean).join(" · ");
}

export function chaptersOf(turns: readonly Turn[], now: number): Chapter[] {
  return turns.map((turn, index) => ({
    turnId: turn.id,
    said: shownPrompt(turn.prompt).trim().replace(/\s+/g, " ") || turn.attachments.map(({ name }) => name).join(", "),
    outcome: outcomeOf(turn),
    at: turn.sentAt ?? null,
    day: dayMark(turn, turns[index - 1], now),
  }));
}

/** Where stepping goes. From inside a long answer, back is first to the message it belongs to. */
export function stepFrom(at: number, inside: boolean, by: 1 | -1, count: number): number {
  const next = by < 0 && inside ? at : at + by;
  return Math.max(0, Math.min(count - 1, next));
}
