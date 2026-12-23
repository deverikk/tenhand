import { invoke } from "@tauri-apps/api/core";
import { createSignal } from "solid-js";
import { executeCommand } from "../../core";
import { sessionPhaseOf, stopSession } from "../session";
import { board, type Card } from "./cards";
import { columnFor } from "./columns";
import { gate, stopChecks } from "./gate";
import { savedNotes, taskWithNotes } from "./notes";
import { defaultChoice, startCard } from "./startCard";

export const [startingOver, setStartingOver] = createSignal<Card | null>(null);

export const stillWorking = (card: Card) =>
  !!gate.get(card.id) || (!!card.sessionId && ["running", "needs-you"].includes(columnOf(card.sessionId) ?? ""));

const columnOf = (sessionId: string) => {
  const phase = sessionPhaseOf(sessionId);
  // Its last turn is over, whatever column that put it in.
  return phase?.kind === "failed" || phase?.kind === "stopped" ? null : columnFor(phase);
};

/** Why a card can't start over now; null when it can. */
export function startOverBlocked(card: Card): string | null {
  const kind = card.sessionId ? sessionPhaseOf(card.sessionId)?.kind : null;
  return kind === "starting" || kind === "setup-failed" ? "Its agent hasn't started yet" : null;
}

export const canStartOver = (card: Card) => !!card.sessionId && !!card.worktree && card.status !== "done";

export interface StartOver {
  /** Keeps the branch under this name. */
  copy: string | null;
  tellNotes: boolean;
  closePull: boolean;
}

async function stopWork(card: Card, sessionId: string) {
  await stopChecks(card.id);
  // Their results would otherwise land on the card once it's new again.
  while (gate.get(card.id)) await new Promise((resolve) => setTimeout(resolve, 100));
  if (!(await stopSession(sessionId))) throw new Error("The agent didn't stop, so nothing was thrown away.");
}

/** Throws away what the agent did and runs the task again in a new worktree and session. */
export async function startOver(card: Card, how: StartOver) {
  const repo = board.project();
  const { sessionId, worktree, branch, base } = card;
  if (!repo || !sessionId || !worktree || !branch) return;
  await stopWork(card, sessionId);
  if (how.closePull && card.pullRepo && card.pullNumber !== null)
    await invoke("github_set_issue_state", {
      repo: card.pullRepo,
      number: card.pullNumber,
      open: false,
      reason: null,
    }).catch((error: { message?: string }) => {
      throw new Error(`Couldn't close the pull request: ${error.message ?? String(error)}`);
    });
  await executeCommand("terminal.closeSession", { sessionId });
  const nextBranch = await invoke<string>("throw_away_worktree", { repo, path: worktree, branch, copy: how.copy });
  const task = how.tellNotes ? taskWithNotes(card.prompt || card.title, savedNotes(card)) : card.prompt;
  const fresh = await board.reset(card.id, task);
  await executeCommand("session.archive", { sessionIds: [sessionId] }).catch((error) =>
    console.error("[board] could not archive a session", error),
  );
  const choice = await defaultChoice(fresh, repo);
  await startCard(fresh, { ...choice, branch: nextBranch, startFrom: base ?? choice.startFrom });
}
