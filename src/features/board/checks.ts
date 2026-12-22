import { clock, seconds, type CommandEnd } from "../session/setup";
import type { Card } from "./cards";

export interface Check {
  name: string;
  command: string;
  /** How long it may take; 0 is no limit. */
  minutes: number;
}

export type CheckOutcome = "passed" | "failed" | "timedOut" | "stopped" | "notRun";
export type CheckStatus = "waiting" | "running" | CheckOutcome;

export interface CheckRun extends Check {
  status: CheckStatus;
  startedAt: number | null;
  ms: number | null;
  output: string[];
}

/** What the board keeps of a run: enough to show the result and to ask for a fix later. */
export interface CheckResult {
  name: string;
  command: string;
  passed: boolean;
  ms: number | null;
  output: string[];
  // Missing from runs saved before checks had limits.
  outcome?: CheckOutcome;
  minutes?: number;
}

const KEPT_LINES = 40;

export const keepTail = (lines: string[], line: string) => [...lines, line].slice(-KEPT_LINES);

export function savedChecks(card: Pick<Card, "checks">): CheckResult[] {
  if (!card.checks) return [];
  try {
    const parsed: unknown = JSON.parse(card.checks);
    return Array.isArray(parsed) ? (parsed as CheckResult[]) : [];
  } catch {
    return [];
  }
}

export const outcomeOf = (result: CheckResult): CheckOutcome => result.outcome ?? (result.passed ? "passed" : "failed");

export const endOf = (end: CommandEnd): CheckOutcome =>
  end.how !== "exited" ? end.how : end.code === 0 ? "passed" : "failed";

const withOutcome = (results: CheckResult[], outcome: CheckOutcome) =>
  results.filter((result) => outcomeOf(result) === outcome);

export const failedChecks = (results: CheckResult[]) => withOutcome(results, "failed");
export const timedOutChecks = (results: CheckResult[]) => withOutcome(results, "timedOut");

export type GateResult = "passed" | "failed" | "stopped" | "none";

export function gateResult(results: CheckResult[]): GateResult {
  if (!results.length) return "none";
  if (results.some((result) => ["stopped", "notRun"].includes(outcomeOf(result)))) return "stopped";
  return results.every((result) => result.passed) ? "passed" : "failed";
}

/** What went wrong: a check that ran out of time is never called failed, as the code may be fine. */
export function problemLine(results: CheckResult[]): string {
  if (gateResult(results) === "stopped") return "You stopped the checks";
  const names = (checks: CheckResult[]) => checks.map((check) => check.name).join(", ");
  const failed = failedChecks(results);
  const late = timedOutChecks(results);
  const after = late.length === 1 && late[0].minutes ? `, stopped after ${late[0].minutes} min` : "";
  return [failed.length && `Checks failed · ${names(failed)}`, late.length && `${names(late)} ran too long${after}`]
    .filter(Boolean)
    .join(" · ");
}

export function checkTime(run: Pick<CheckRun, "status" | "startedAt" | "ms" | "minutes">, now: number): string {
  if (run.status === "waiting") return "Waiting";
  if (run.status === "notRun") return "Didn't run";
  if (run.status === "timedOut") return "Ran too long";
  if (run.status === "stopped") return `Stopped at ${clock(run.ms ?? 0)}`;
  if (run.status !== "running") return run.ms === null ? "" : seconds(run.ms);
  const ms = now - (run.startedAt ?? now);
  const pastHalf = run.minutes > 0 && ms >= (run.minutes * 60_000) / 2;
  return pastHalf ? `${clock(ms)} of ${run.minutes} min` : clock(ms);
}

export const resultRow = (result: CheckResult): CheckRun => ({
  name: result.name,
  command: result.command,
  minutes: result.minutes ?? 0,
  status: outcomeOf(result),
  startedAt: null,
  ms: result.ms,
  output: result.output,
});

export function fixPrompt(results: CheckResult[]): string {
  const sections = [...failedChecks(results), ...timedOutChecks(results)].map((check) => {
    const late = outcomeOf(check) === "timedOut" ? `Stopped: it ran longer than ${check.minutes} min.\n\n` : "";
    return `### ${check.name} (\`${check.command}\`)\n\n${late}\`\`\`\n${check.output.join("\n")}\n\`\`\``;
  });
  return `These checks didn't pass before review:\n\n${sections.join("\n\n")}\n\nFix them; the checks run again when you finish.`;
}
