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
