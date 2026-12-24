import type { MenuAction, SessionPhase } from "../session";
import { planSteps, stepCount } from "../session/plan";

export type ColumnId = "backlog" | "running" | "needs-you" | "review" | "done";

export interface Column {
  id: ColumnId;
  title: string;
  empty: string;
}

export const columns: readonly Column[] = [
  { id: "backlog", title: "Backlog", empty: "Tasks waiting to start" },
  { id: "running", title: "Running", empty: "Agents at work show up here" },
  { id: "needs-you", title: "Needs you", empty: "Nothing is waiting on you" },
  { id: "review", title: "Review", empty: "Finished work lands here" },
  { id: "done", title: "Done", empty: "Accepted work ends up here" },
];

interface Placed {
  id: number;
  status: ColumnId;
  position: number;
  queuePosition: number | null;
}

/** The cards waiting to start, first to start first. */
export const inLine = <T extends Placed>(cards: readonly T[]) =>
  cards
    .filter((card) => card.status === "backlog" && card.queuePosition !== null)
    .sort((a, b) => a.queuePosition! - b.queuePosition! || a.id - b.id);

/** A column's cards from top to bottom; Backlog begins with the ones in line. */
export function inColumn<T extends Placed>(cards: readonly T[], column: ColumnId) {
  const placed = cards
    .filter((card) => card.status === column && (column !== "backlog" || card.queuePosition === null))
    .sort((a, b) => a.position - b.position || a.id - b.id);
  return column === "backlog" ? [...inLine(cards), ...placed] : placed;
}

export const columnTitle = (id: ColumnId) => columns.find((column) => column.id === id)?.title ?? id;

interface Waiting {
  id: number;
  status: ColumnId;
  waitsFor: number | null;
}

/** The unfinished card this one waits for; a card that's done or gone holds nothing up. */
export function waitingOn<T extends Waiting>(card: T, cards: readonly T[]): T | null {
  if (card.waitsFor === null) return null;
  const other = cards.find((each) => each.id === card.waitsFor);
  return other && other.status !== "done" ? other : null;
}

/** Whether the card (id, or none for a new one) may wait for `target` without anything waiting on itself. */
export function canWaitFor<T extends Waiting>(id: number | undefined, target: T, cards: readonly T[]) {
  if (target.id === id || target.status === "done") return false;
  const seen = new Set<number>();
  for (let next = target.waitsFor; next !== null && !seen.has(next);) {
    if (next === id) return false;
    seen.add(next);
    next = cards.find((each) => each.id === next)?.waitsFor ?? null;
  }
  return true;
}

// Cards move on their own from agent events; by hand you only finish one or put it back.
const BLOCKED: Partial<Record<ColumnId, string>> = {
  running: "Start the task to run it",
  "needs-you": "Cards land here when the agent needs you",
  review: "Cards land here when the agent finishes",
};

export function moveBlocked(from: ColumnId, to: ColumnId): string | null {
  return from === to || startsOnDrop(from, to) || sendsBackOnDrop(from, to) ? null : (BLOCKED[to] ?? null);
}

/** The Move to menu: every column, with the ones a card can't go to saying why. */
export function moveActions(status: ColumnId, onMove: (to: ColumnId) => void): MenuAction[] {
  return columns.map((column) => ({
    label: column.title,
    disabledReason: column.id === status ? "It's here now" : (moveBlocked(status, column.id) ?? undefined),
    run: () => onMove(column.id),
  }));
}

// A Backlog card dropped on Running asks how to start rather than moving.
export const startsOnDrop = (from: ColumnId, to: ColumnId) => from === "backlog" && to === "running";

// A card in Review goes back to work with a note.
export const sendsBackOnDrop = (from: ColumnId, to: ColumnId) => from === "review" && to === "running";

// Between the neighbours at index, so nothing else in the column has to move.
export function positionAt(column: readonly { position: number }[], index: number) {
  if (!column.length) return 0;
  if (index <= 0) return column[0].position - 1;
  if (index >= column.length) return column[column.length - 1].position + 1;
  return (column[index - 1].position + column[index].position) / 2;
}

// Permissions and failed runs wait on you; only a clean finish is ready to read.
export function columnFor(phase: SessionPhase | null): ColumnId | null {
  if (!phase) return null;
  if (phase.kind === "starting" || phase.kind === "running") return "running";
  return phase.kind === "done" ? "review" : "needs-you";
}

const SETUP_ENDED = {
  failed: "the setup script failed",
  timedOut: "setup ran too long",
  stopped: "you stopped setup",
};

export function phaseLine(phase: SessionPhase): string {
  switch (phase.kind) {
    case "starting":
      return "Creating worktree";
    case "running":
      return phase.note ?? "Working";
    case "permission":
    case "question":
      return phase.detail;
    case "plan": {
      const steps = planSteps(phase.plan).length;
      return steps ? `Plan ready · ${stepCount(steps)}` : "Plan ready";
    }
    case "setup-failed":
      return `Couldn't start · ${SETUP_ENDED[phase.how]}`;
    case "done":
      return "Finished";
    case "failed":
      return phase.detail ? `Run stopped · ${phase.detail}` : "Run stopped";
    case "limit":
      return "Stopped at its spending limit";
    case "stopped":
      return "Stopped by you";
  }
}

export const isFailure = (phase: SessionPhase) =>
  phase.kind === "failed" || (phase.kind === "setup-failed" && phase.how !== "stopped");

export function runTime(card: { runMs: number; runningSince: number | null }, now: number): number {
  return card.runMs + (card.runningSince === null ? 0 : Math.max(0, now - card.runningSince));
}

export function formatRunTime(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return "<1m";
  if (minutes < 60) return `${minutes}m`;
  const rest = minutes % 60;
  return rest ? `${Math.floor(minutes / 60)}h ${rest}m` : `${minutes / 60}h`;
}
