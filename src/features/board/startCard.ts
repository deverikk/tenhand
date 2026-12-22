import { executeCommand } from "../../core";
import {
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

/** Starts the card in a new worktree and session; the card shows in Running straight away. */
export async function startCard(card: Card, choice: StartChoice) {
  const repo = board.project();
  if (!repo) return;
  const sessionId = crypto.randomUUID();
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
      onWorktree: (made) =>
        board.started(card, { sessionId, branch: made.branch, path: made.path, base: choice.startFrom }),
    } satisfies StartInWorktree);
  } catch (reason) {
    board.reload();
    throw new Error(`Couldn't start “${card.title}”: ${String(reason)}`);
  }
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
