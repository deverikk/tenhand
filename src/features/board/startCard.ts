import { executeCommand } from "../../core";
import {
  answerSetup,
  branchFromMessage,
  sessionPhaseOf,
  settingUp,
  stopSetup,
  type Branches,
  type StartInWorktree,
} from "../session";
import { board, type Card } from "./cards";
import { gate, stopChecks } from "./gate";
import type { StartChoice } from "./StartPopover";

const starting = new Set<number>();

interface StartOptions {
  byItself?: boolean;
  started?(sessionId: string): void;
}

/** Starts the card in a new worktree and session; the card shows in Running straight away. */
async function start(card: Card, repo: string, choice: StartChoice, on: StartOptions = {}) {
  if (starting.has(card.id)) return;
  const sessionId = crypto.randomUUID();
  starting.add(card.id);
  board.starting(card);
  try {
    await executeCommand("session.startInWorktree", {
      sessionId,
      repo,
      branch: choice.branch,
      startFrom: choice.startFrom,
      prompt: card.prompt || card.title,
      runSetupScript: choice.runSetupScript,
      permissionMode: card.planFirst ? "plan" : undefined,
      onWorktree: async (made) => {
        const place = { sessionId, branch: made.branch, path: made.path, base: choice.startFrom };
        await board.started(card, { ...place, byItself: !!on.byItself });
        on.started?.(sessionId);
      },
    } satisfies StartInWorktree);
  } finally {
    starting.delete(card.id);
  }
}

export async function startCard(card: Card, choice: StartChoice) {
  const repo = board.project();
  if (!repo) return;
  try {
    await start(card, repo, choice);
  } catch (reason) {
    board.reload();
    throw new Error(`Couldn't start “${card.title}”: ${String(reason)}`);
  }
}

/** Starts a card without asking how. One that can't start waits in Needs you, saying why. */
export async function startAsIs(card: Card, repo: string, on: StartOptions & { failed?(reason: string): void } = {}) {
  let hasSession = false;
  const started = (sessionId: string) => {
    hasSession = true;
    on.started?.(sessionId);
  };
  try {
    await start(card, repo, await defaultChoice(card, repo), { byItself: on.byItself, started });
  } catch (error) {
    // Once it has a session, that session shows what went wrong.
    if (hasSession) return;
    const reason = String(error).replace(/^Error: /, "");
    await board.failStart(card.id, reason);
    on.failed?.(reason);
  }
}

/** Tries again after a card couldn't start, or after its setup failed or was stopped. */
export function retryStart(card: Card, repo: string) {
  if (card.sessionId) answerSetup(card.sessionId, "retry");
  else return startAsIs(card, repo);
}

/** Stops whatever the card is doing: its checks, its setup script or its agent. */
export function stopCard(card: Card) {
  if (gate.get(card.id)) return stopChecks(card.id);
  if (!card.sessionId) return;
  if (sessionPhaseOf(card.sessionId)?.kind === "starting" && settingUp(card.sessionId))
    return stopSetup(card.sessionId);
  return executeCommand("session.stop", { sessionId: card.sessionId });
}

/** What the Start popover picks on its own, for a card that starts by itself. */
export async function defaultChoice(card: Card, repo: string): Promise<StartChoice> {
  const [branches, script] = await Promise.all([
    executeCommand<Branches>("project.listBranches", { repo }).catch(() => null),
    executeCommand<string | null>("project.readSetupScript", { repo }).catch(() => null),
  ]);
  return {
    branch: branchFromMessage(card.title) || "feat/task",
    startFrom: branches?.current ?? branches?.all[0] ?? "HEAD",
    runSetupScript: !!script,
  };
}
