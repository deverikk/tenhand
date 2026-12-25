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
import { takeAlong } from "./cardFiles";
import { savedStart, type QueuedCard } from "./line";
import { queue } from "./queue";
import type { StartChoice } from "./StartPopover";

interface StartOptions {
  byItself?: boolean;
  started?(sessionId: string): void;
}

/** Starts the card in a new worktree and session; the card shows in Running straight away. */
async function start(card: Card, repo: string, chosen: StartChoice | undefined, on: StartOptions = {}) {
  if (queue.launching(card.id)) return;
  const sessionId = crypto.randomUUID();
  queue.launch(card.id, sessionId);
  board.starting(card);
  try {
    const choice = chosen ?? (await defaultChoice(card, repo));
    const { prompt, attachments } = await takeAlong(card, sessionId);
    await executeCommand("session.startInWorktree", {
      sessionId,
      repo,
      branch: choice.branch,
      startFrom: choice.startFrom,
      prompt,
      attachments,
      runSetupScript: choice.runSetupScript,
      model: card.model ?? undefined,
      effort: card.effort ?? undefined,
      permissionMode: card.planFirst ? "plan" : (card.permissionMode ?? undefined),
      onWorktree: async (made) => {
        const place = { sessionId, branch: made.branch, path: made.path, base: choice.startFrom };
        await board.started(card, { ...place, byItself: !!on.byItself });
        on.started?.(sessionId);
      },
    } satisfies StartInWorktree);
  } finally {
    queue.launched(card.id);
  }
}

/** Starts the card, or puts it in line when enough agents are at work; `now` goes over that limit. */
export async function startCard(card: Card, choice: StartChoice, now = false) {
  const repo = board.project();
  if (!repo) return;
  if (!now && queue.holdsBack(card)) return queue.add(card, { choice });
  try {
    await start(card, repo, choice);
  } catch (reason) {
    board.reload();
    throw new Error(`Couldn't start “${card.title}”: ${String(reason)}`);
  }
}

interface StartAsIs extends StartOptions {
  choice?: StartChoice;
  failed?(reason: string): void;
}

/** Starts a card without asking how. One that can't start waits in Needs you, saying why. */
async function startAsIs(card: Card, repo: string, on: StartAsIs = {}) {
  let hasSession = false;
  const started = (sessionId: string) => {
    hasSession = true;
    on.started?.(sessionId);
  };
  try {
    await start(card, repo, on.choice, { byItself: on.byItself, started });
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
  else if (queue.holdsBack(card)) return queue.add(card);
  else return startAsIs(card, repo);
}

export interface QueueNews {
  /** Tells about a card that joined the line by itself, once what it waited for was done. */
  started(queued: QueuedCard, sessionId: string, blocker: string): void;
  failed(queued: QueuedCard, reason: string): void;
}

/** Starts a card from the line the way it was put there. */
export function startQueued(queued: QueuedCard, news?: QueueNews) {
  const { choice, blocker } = savedStart(queued.card);
  return startAsIs(queued.card, queued.project, {
    choice,
    byItself: blocker !== undefined,
    started: (sessionId) => blocker !== undefined && news?.started(queued, sessionId, blocker),
    failed: (reason) => news?.failed(queued, reason),
  });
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
