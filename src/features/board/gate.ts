import { Channel, invoke } from "@tauri-apps/api/core";
import { createRoot } from "solid-js";
import { createStore, produce } from "solid-js/store";
import { executeCommand } from "../../core";
import { board, type Card } from "./cards";
import { openCard } from "./openCard";

export interface Check {
  name: string;
  command: string;
}

export type CheckStatus = "waiting" | "running" | "passed" | "failed";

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

export const failedChecks = (results: CheckResult[]) => results.filter((result) => !result.passed);

export function fixPrompt(failed: CheckResult[]): string {
  const sections = failed.map(
    (check) => `### ${check.name} (\`${check.command}\`)\n\n\`\`\`\n${check.output.join("\n")}\n\`\`\``,
  );
  return `These checks failed before review:\n\n${sections.join("\n\n")}\n\nFix them; the checks run again when you finish.`;
}

// Live runs by card, for the Running card's check rows.
export const gate = createRoot(() => {
  const [runs, setRuns] = createStore<Record<number, CheckRun[]>>({});
  const cards = new Map<number, Card>();
  const edit = (id: number, index: number, change: (run: CheckRun) => void) =>
    setRuns(produce((all) => all[id] && change(all[id][index])));
  return {
    get: (id: number): CheckRun[] | undefined => runs[id],
    cards: () => [...cards.values()],
    start: (card: Card, checks: Check[]) => {
      cards.set(card.id, card);
      setRuns(
        card.id,
        checks.map((check) => ({ ...check, status: "waiting", startedAt: null, ms: null, output: [] })),
      );
    },
    edit,
    finish: (id: number) => {
      cards.delete(id);
      setRuns(produce((all) => void delete all[id]));
    },
  };
});

/** Cards whose checks are running now, in any project. */
export const checkingCards = () => gate.cards();

/**
 * Runs the project's checks one after another in the card's worktree and keeps the result.
 * "none" when the project has no checks.
 */
export async function runGate(card: Card): Promise<"passed" | "failed" | "none"> {
  if (!card.worktree) return "none";
  let checks: Check[];
  try {
    checks = await invoke<Check[]>("read_checks", { worktree: card.worktree });
  } catch (error) {
    checks = [];
    await board.saveChecks(card.id, [
      { name: "Checks file", command: ".tenhand/checks.json", passed: false, ms: null, output: [String(error)] },
    ]);
    return "failed";
  }
  if (!checks.length) return "none";

  gate.start(card, checks);
  const results: CheckResult[] = [];
  for (const [index, check] of checks.entries()) {
    const startedAt = Date.now();
    gate.edit(card.id, index, (run) => Object.assign(run, { status: "running", startedAt }));
    const output = new Channel<string>();
    output.onmessage = (line) => gate.edit(card.id, index, (run) => (run.output = keepTail(run.output, line)));
    let code: number;
    try {
      code = await invoke<number>("run_check", { worktree: card.worktree, command: check.command, onOutput: output });
    } catch (error) {
      gate.edit(card.id, index, (run) => (run.output = keepTail(run.output, String(error))));
      code = -1;
    }
    const ms = Date.now() - startedAt;
    const passed = code === 0;
    gate.edit(card.id, index, (run) => Object.assign(run, { status: passed ? "passed" : "failed", ms }));
    results.push({ ...check, passed, ms, output: passed ? [] : (gate.get(card.id)?.[index].output ?? []) });
  }
  await board.saveChecks(card.id, results).finally(() => gate.finish(card.id));
  return failedChecks(results).length ? "failed" : "passed";
}

/** Opens the card with a message about the failed checks in its box; nothing is sent until you press Enter. */
export async function fixWithAgent(card: Card) {
  await openCard(card);
  await executeCommand("session.draft", { text: fixPrompt(failedChecks(savedChecks(card))) });
}

export const formatSeconds = (ms: number) =>
  ms < 60_000 ? `${Math.max(1, Math.round(ms / 1000))}s` : `${Math.round(ms / 60_000)}m`;
