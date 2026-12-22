import { readDenial } from "../../../sidecar/src/denial.ts";
import type { Turn } from "./messages";
import type { ToolCall } from "./ToolCard";

export const PLAN_TOOL = "ExitPlanMode";

/** A plan's top-level list items as plain text, for places too small for the whole plan. */
export function planSteps(plan: string): string[] {
  const steps: string[] = [];
  for (const line of plan.split("\n")) {
    const item = /^ {0,1}(?:\d+[.)]|[-*+])\s+(.+)$/.exec(line);
    if (item) steps.push(item[1].replace(/\*\*|__|`/g, "").trim());
  }
  return steps;
}

export const stepCount = (steps: number) => `${steps} ${steps === 1 ? "step" : "steps"}`;

export const planOf = (tool: ToolCall) => (typeof tool.input?.plan === "string" ? tool.input.plan : "");

export const plansIn = (turns: Turn[]): ToolCall[] =>
  turns.flatMap((turn) =>
    turn.items.filter((item): item is ToolCall => item.kind === "tool" && item.name === PLAN_TOOL),
  );

/** The plan you sent back just before this one, if this one answers it. */
export function sentBackPlan(turns: Turn[], requestId: string): string {
  const before = plansIn(turns).filter((tool) => tool.id !== requestId);
  const last = before.at(-1);
  return last && readDenial(last.output) ? planOf(last) : "";
}

export type PlanChange =
  { kind: "same"; from: number; to: number } | { kind: "changed" | "new"; at: number; step: string };

export function planChanges(before: string[], after: string[]): { changes: PlanChange[]; removed: number } {
  const changes: PlanChange[] = [];
  const kept = after.filter((step) => before.includes(step)).length;
  let replaced = 0;
  after.forEach((step, index) => {
    const at = index + 1;
    const last = changes.at(-1);
    if (before.includes(step)) {
      if (last?.kind === "same") last.to = at;
      else changes.push({ kind: "same", from: at, to: at });
    } else {
      changes.push({ kind: replaced < before.length - kept ? "changed" : "new", at, step });
      replaced++;
    }
  });
  return { changes, removed: Math.max(0, before.length - after.length) };
}

export function sameText({ from, to }: { from: number; to: number }): string {
  if (from === to) return `${from} stays the same`;
  return `${from}${to === from + 1 ? " and " : " to "}${to} stay the same`;
}

export const stepQuote = (index: number, step: string) => `Step ${index + 1}, "${step}": `;

export function toggleQuote(text: string, quote: string): string {
  if (text.includes(quote)) return text.replace(quote, "").replace(/\n+$/, "");
  return text.trim() ? `${text.replace(/\s+$/, "")}\n${quote}` : quote;
}
