import { Channel, invoke } from "@tauri-apps/api/core";
import { createRoot } from "solid-js";
import { createStore, produce } from "solid-js/store";
import { executeCommand } from "../../core";
import type { CommandEnd } from "../session/setup";
import { board, type Card } from "./cards";
import {
  endOf,
  fixPrompt,
  gateResult,
  keepTail,
  savedChecks,
  type Check,
  type CheckOutcome,
  type CheckResult,
  type CheckRun,
  type GateResult,
} from "./checks";
import { openCard } from "./openCard";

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

// What each checking card runs now, and the cards whose checks you stopped.
const commands = new Map<number, string>();
const stopping = new Set<number>();

/** Ends the running check; the ones after it don't run. */
export async function stopChecks(cardId: number) {
  if (!gate.get(cardId)) return;
  stopping.add(cardId);
  const id = commands.get(cardId);
  if (id) await invoke("stop_command", { id });
}

async function runCheck(card: Card, index: number, check: Check): Promise<CheckOutcome> {
  const output = new Channel<string>();
  const print = (line: string) => gate.edit(card.id, index, (run) => (run.output = keepTail(run.output, line)));
  output.onmessage = print;
  const id = crypto.randomUUID();
  commands.set(card.id, id);
  try {
    const { command, minutes } = check;
    const args = { id, worktree: card.worktree, command, minutes, onOutput: output };
    return endOf(await invoke<CommandEnd>("run_check", args));
  } catch (error) {
    print(String(error));
    return "failed";
  } finally {
    commands.delete(card.id);
  }
}

/**
 * Runs the project's checks one after another in the card's worktree and keeps the result.
 * "none" when the project has no checks.
 */
export async function runGate(card: Card): Promise<GateResult> {
  if (!card.worktree) return "none";
  let checks: Check[];
  try {
    checks = await invoke<Check[]>("read_checks", { worktree: card.worktree });
  } catch (error) {
    await board.saveChecks(card.id, [
      { name: "Checks file", command: ".tenhand/checks.json", passed: false, ms: null, output: [String(error)] },
    ]);
    return "failed";
  }
  if (!checks.length) return "none";

  stopping.delete(card.id);
  gate.start(card, checks);
  const results: CheckResult[] = [];
  for (const [index, check] of checks.entries()) {
    if (stopping.has(card.id)) {
      results.push({ ...check, outcome: "notRun", passed: false, ms: null, output: [] });
      continue;
    }
    const startedAt = Date.now();
    gate.edit(card.id, index, (run) => Object.assign(run, { status: "running", startedAt }));
    const outcome = await runCheck(card, index, check);
    const ms = Date.now() - startedAt;
    const passed = outcome === "passed";
    gate.edit(card.id, index, (run) => Object.assign(run, { status: outcome, ms }));
    results.push({
      ...check,
      outcome,
      passed,
      ms,
      output: passed ? [] : [...(gate.get(card.id)?.[index].output ?? [])],
    });
  }
  await board.saveChecks(card.id, results).finally(() => {
    stopping.delete(card.id);
    gate.finish(card.id);
  });
  return gateResult(results);
}

/** Opens the card with a message about the failed checks in its box; nothing is sent until you press Enter. */
export async function fixWithAgent(card: Card) {
  await openCard(card);
  await executeCommand("session.draft", { text: fixPrompt(savedChecks(card)) });
}
