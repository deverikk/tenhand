import { lookingLabel, lookingRuns } from "./looking";
import type { TurnItem } from "./messages";
import { PLAN_TOOL } from "./plan";
import { ASK_USER } from "./questions";
import { isSubagent, startedTogether, statusOf } from "./subagents";
import { isTaskTool } from "./taskList";
import type { ToolCall } from "./ToolCard";
import { kindOf } from "./toolFacts";
import { SHOW_ARTIFACT } from "./tools";

/** How much of what Claude does the chat shows. */
export type Detail = "summary" | "normal" | "everything";

export const DETAILS: Detail[] = ["summary", "normal", "everything"];

export const DETAIL_NAMES: Record<Detail, string> = {
  summary: "Summary",
  normal: "Normal",
  everything: "Everything",
};

export const nextDetail = (detail: Detail) => DETAILS[(DETAILS.indexOf(detail) + 1) % DETAILS.length];

export const parseDetail = (value: unknown): Detail | null => DETAILS.find((detail) => detail === value) ?? null;

export interface Fold {
  id: string;
  items: TurnItem[];
  /** Empty when nothing in it is worth a line. */
  label: string;
}

const several = (count: number, one: string) => `${count} ${one}${count === 1 ? "" : "s"}`;

const countsAsStep = (item: TurnItem): item is ToolCall => item.kind === "tool" && !isTaskTool(item.name);

/** "Changed 2 files, read 12 files, ran 3 commands · 1 step failed" */
export function workLabel(items: readonly TurnItem[]): string {
  const steps = items.filter(countsAsStep);
  const changed = new Set<string>();
  const looks: ToolCall[] = [];
  let subagents = 0;
  let others = 0;
  for (const step of steps) {
    const kind = kindOf(step.name);
    if (isSubagent(step)) subagents++;
    else if (kind === "edit") {
      if (step.status === "done") changed.add(String(step.input?.file_path ?? step.id));
    } else if (kind === "other") others++;
    else looks.push(step);
  }
  const looked = lookingLabel(looks);
  const label = [
    changed.size && `changed ${several(changed.size, "file")}`,
    looked && looked.charAt(0).toLowerCase() + looked.slice(1),
    subagents && `asked ${several(subagents, "subagent")}`,
    others && `took ${several(others, looked || changed.size || subagents ? "other step" : "step")}`,
  ]
    .filter(Boolean)
    .join(", ");
  const failed = steps.filter(({ status }) => status === "failed").length;
  const said = label.charAt(0).toUpperCase() + label.slice(1);
  return [said, failed && `${several(failed, "step")} failed`].filter(Boolean).join(" · ");
}

const NEVER_FOLDED = new Set([ASK_USER, PLAN_TOOL, SHOW_ARTIFACT]);

/** Everything but the answer, what still runs and what the reader has to know about. */
function workFolds(items: readonly TurnItem[]): Fold[] {
  const last = (is: (item: TurnItem) => boolean) => items.reduce((found, item, at) => (is(item) ? at : found), -1);
  const lastStep = last(countsAsStep);
  const lastText = last((item) => item.kind === "text" && item.text.trim() !== "");
  const answers = Math.min(lastStep + 1, lastText);
  const busy = new Set(
    [...startedTogether(items as TurnItem[]).values()]
      .filter((tools) => tools.some((tool) => statusOf(tool) === "running"))
      .flatMap((tools) => tools.map(({ id }) => id)),
  );
  const stays = (item: TurnItem, index: number) => {
    if (item.kind === "text") return index >= answers;
    if (item.kind === "thinking") return false;
    if (item.kind === "hook") return item.result !== "quiet";
    if (item.kind !== "tool") return true;
    if (item.status === "running" || busy.has(item.id) || NEVER_FOLDED.has(item.name)) return true;
    if (item.status === "failed") return index === items.length - 1;
    return !!item.pictures?.length;
  };
  const folds: Fold[] = [];
  let run: TurnItem[] = [];
  let first = 0;
  const close = () => {
    if (run.length) folds.push({ id: `${first}/work`, items: run, label: workLabel(run) });
    run = [];
  };
  items.forEach((item, index) => {
    if (stays(item, index)) return close();
    if (!run.length) first = index;
    run.push(item);
  });
  close();
  return folds;
}

/** The runs of steps that show as one line. Their ids are only unique within a turn. */
export function foldsOf(items: readonly TurnItem[], detail: Detail): Fold[] {
  if (detail === "everything") return [];
  if (detail === "summary") return workFolds(items);
  return [...lookingRuns(items)].map(([first, run]) => ({
    id: `${first}/steps`,
    items: run,
    label: lookingLabel(run),
  }));
}
