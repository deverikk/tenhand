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

export function inColumn<T extends { status: ColumnId; position: number; id: number }>(
  cards: readonly T[],
  column: ColumnId,
) {
  return cards.filter((card) => card.status === column).sort((a, b) => a.position - b.position || a.id - b.id);
}

// Cards move on their own from agent events; by hand you only finish one or put it back.
const BLOCKED: Partial<Record<ColumnId, string>> = {
  running: "Start the task to run it",
  "needs-you": "Cards land here when the agent needs you",
  review: "Cards land here when the agent finishes",
};

export function moveBlocked(from: ColumnId, to: ColumnId): string | null {
  return from === to || startsOnDrop(from, to) ? null : (BLOCKED[to] ?? null);
}

// A Backlog card dropped on Running asks how to start rather than moving.
export const startsOnDrop = (from: ColumnId, to: ColumnId) => from === "backlog" && to === "running";

// Between the neighbours at index, so nothing else in the column has to move.
export function positionAt(column: readonly { position: number }[], index: number) {
  if (!column.length) return 0;
  if (index <= 0) return column[0].position - 1;
  if (index >= column.length) return column[column.length - 1].position + 1;
  return (column[index - 1].position + column[index].position) / 2;
}
