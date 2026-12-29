import { workLabel } from "./folding";
import type { Task } from "./taskList";
import { cardSummary, rowLabel } from "./toolFacts";
import { turnFiles } from "./turnFiles";

export function activityOf(task: Task) {
  const tool = task.work.at(-1);
  if (!tool) return null;
  const { text, rest = "", style } = cardSummary(tool);
  return { label: rowLabel(tool), text: text + rest, code: style !== "prose" };
}

export const workOf = ({ work, status }: Task, cwd: string) => ({
  label: workLabel(work),
  files: turnFiles({ items: work, status: status === "doing" ? "running" : "done" }, cwd).files,
});
