import { storedSettings } from "../../core";
import { activity, shortDuration } from "./dashboard";
import { timeAgo } from "./history";
import type { Turn, TurnItem } from "./messages";
import type { SessionRun } from "./runs";
import { isTaskTool } from "./taskList";
import { EDIT_TOOLS } from "./turnFiles";
import { formatCost } from "./usage";
import { waitNote } from "./waits";

/** How far a chat had come when you left it. */
export interface LeftAt {
  at: number;
  turns: number;
  /** Texts and steps in the last of those turns, as a saved chat keeps nothing else. */
  items: number;
  spent: number;
}

/** Where what's new begins: at an item of a turn, or at the turn's own message. */
export interface NewFrom {
  turnId: string;
  item: TurnItem | null;
}

export interface Recap {
  look: "done" | "running" | "stopped" | "needs";
  title: string;
  body: string;
  review: boolean;
}

const AWAY = 5 * 60_000;
const KEEP = 200;
const KEY = "tenhand.session.left";

export const sinceLeftSettings = storedSettings("tenhand.sinceLeft", (raw) => ({ on: !raw?.includes("false") }));

const counts = (item: TurnItem) => item.kind === "text" || (item.kind === "tool" && !isTaskTool(item.name));

export const leftAt = (turns: readonly Turn[], spent: number, now: number): LeftAt => ({
  at: now,
  turns: turns.length,
  items: turns.at(-1)?.items.filter(counts).length ?? 0,
  spent,
});

function read(): Record<string, LeftAt> {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "null") ?? {};
  } catch {
    return {};
  }
}

export const leftPlaces = {
  get: (sessionId: string): LeftAt | undefined => read()[sessionId],
  note(sessionId: string, turns: readonly Turn[], spent: number) {
    if (!turns.length) return;
    const { [sessionId]: _, ...others } = read();
    const kept = Object.entries(others).slice(1 - KEEP);
    localStorage.setItem(
      KEY,
      JSON.stringify({ ...Object.fromEntries(kept), [sessionId]: leftAt(turns, spent, Date.now()) }),
    );
  },
};

export function newFrom(turns: readonly Turn[], left: LeftAt): NewFrom | null {
  const turn = turns[left.turns - 1];
  if (!turn) return null;
  const item = turn.items.filter(counts)[left.items];
  if (item) return { turnId: turn.id, item };
  const next = turns[left.turns];
  return next ? { turnId: next.id, item: null } : null;
}

export const wasAway = (left: LeftAt | undefined, now: number): left is LeftAt => !!left && now - left.at >= AWAY;

const several = (count: number, one: string) => `${count} ${one}${count === 1 ? "" : "s"}`;
const sentence = (parts: (string | false)[]) => parts.filter(Boolean).join(", ");
const lower = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

/** What happened since, from what is known already. */
export function recapOf(run: SessionRun, from: NewFrom, left: LeftAt, now: number): Recap {
  const at = run.turns.findIndex(({ id }) => id === from.turnId);
  const items = run.turns.slice(at).flatMap(({ items }, index) => {
    const first = index === 0 && from.item ? items.indexOf(from.item) : 0;
    return items.slice(Math.max(0, first));
  });
  const tools = items.filter((item) => item.kind === "tool").filter(counts);
  const edited = tools.flatMap((tool) =>
    tool.kind === "tool" && EDIT_TOOLS.has(tool.name) && tool.status === "done"
      ? [String(tool.input?.file_path ?? tool.id)]
      : [],
  );
  const files = new Set(edited).size;
  const changed = files > 0 && `${several(files, "file")} changed`;
  const turn = run.turns.at(-1)!;
  const steps = several(tools.length, "step");
  if (run.permissions.length) return { look: "needs", title: sentence([steps, changed]), body: "", review: false };
  if (turn.status === "running") {
    const { verb, detail } = activity(run);
    const waiting = run.wait && waitNote(run.wait);
    return {
      look: "running",
      title: waiting || `Still working, ${steps} so far`,
      body: [changed && `${changed}.`, !waiting && `Now ${lower([verb, detail].filter(Boolean).join(" "))}`]
        .filter(Boolean)
        .join(" "),
      review: false,
    };
  }
  const ended = turn.repliedAt ? ` ${lower(timeAgo(turn.repliedAt, now))}` : "";
  if (turn.status !== "done") {
    const why = turn.status === "failed" && (run.failure?.title ?? turn.detail);
    return {
      look: "stopped",
      title: `Stopped${ended}`,
      body: [why && `${why.replace(/\.$/, "")}.`, changed && `${changed} before that.`].filter(Boolean).join(" "),
      review: files > 0,
    };
  }
  const cost = run.spent - left.spent;
  const took = turn.repliedAt && turn.sentAt !== undefined ? turn.repliedAt - turn.sentAt : 0;
  const facts = sentence([changed, cost >= 0.005 && formatCost(cost)]);
  return {
    look: "done",
    title: `Claude finished${ended}`,
    body: [facts && `${facts}.`, took >= 60_000 && `It took ${shortDuration(took)}.`].filter(Boolean).join(" "),
    review: files > 0,
  };
}
