import { invoke } from "@tauri-apps/api/core";
import { createEffect, createRoot, on, untrack } from "solid-js";
import { activePage, executeCommand, toDisposable, type Feature } from "../../core";
import {
  holdResumes,
  projectFor,
  sessionCost,
  sessionIds,
  sessionLimit,
  sessionPhaseOf,
  sessionPulls,
  shareRoom,
  type SessionSummary,
} from "../session";
import { board, type Card } from "./cards";
import { createAutoStart, type ReadyCard } from "./autoStart";
import { savedChecks, type GateResult } from "./checks";
import { fixWithAgent, gate as checking, runGate } from "./gate";
import { checksFailed, couldntStart, planReady, readyForReview, setupFailed, startedByItself } from "./notices";
import { approvePlan } from "./plan";
import { canOpenPull, setOpeningPull, type PullRequest } from "./pull";
import { openPullFor, PullOverlay } from "./PullDialog";
import { setStartingIssue, type IssueToStart } from "./issue";
import { IssueOverlay } from "./IssueDialog";
import { MoveSessionOverlay } from "./MoveSessionDialog";
import { setMovingSession } from "./moveSession";
import type { Notice } from "../notifications/notice";
import { hasRoom } from "./line";
import { queue } from "./queue";
import { retryStart, startQueued, stopCard, type QueueNews } from "./startCard";
import { columnFor, phaseLine, type ColumnId } from "./columns";
import { BoardPage } from "./BoardPage";
import { CardBar, CardList } from "./CardView";
import { PlanPane } from "./PlanPane";
import { openCard } from "./openCard";
import { StartOverOverlay } from "./StartOverDialog";
import { BoardIcon, PlanIcon } from "./icons";

type SessionPull = Pick<PullRequest, "path" | "base" | "branch" | "title" | "task"> & {
  sessionId: string;
  folder: string;
};

export const boardFeature: Feature = {
  id: "board",
  activate(ctx) {
    let returnTo: string | null = null;
    const onBoard = () => activePage.get() === "board";
    const shown = () => onBoard() || activePage.get() === "board.card";
    const toggle = () => {
      if (onBoard()) return activePage.set(returnTo);
      if (!shown()) returnTo = activePage.get();
      activePage.set("board");
    };

    const post = (notice: Notice) => ctx.events.emit("notifications.post", notice);

    // A finished run passes the project's checks before it reaches Review; the card's news is toasted.
    const follow = async (sessionId: string, column: ColumnId) => {
      let gate: GateResult = "none";
      if (column === "review") {
        const card = await board.cardForSession(sessionId);
        if (card) gate = await runGate(card);
        if (gate === "failed" || gate === "stopped") column = "needs-you";
      }
      const moved = await board.follow(sessionId, column);
      if (!moved) return;
      const card = await board.refreshFiles(moved.id);
      const phase = sessionPhaseOf(sessionId);
      if (gate === "stopped") return;
      if (gate === "failed") post(checksFailed(card, sessionId, savedChecks(card)));
      else if (column === "review") post(readyForReview(card, sessionId, gate === "passed"));
      else if (phase?.kind === "plan") post(planReady(card, sessionId, phase));
      else if (phase?.kind === "setup-failed" && phase.how !== "stopped")
        post(setupFailed(card, sessionId, phaseLine(phase)));
    };
    const checkAgain = async (card: Card) => {
      if (!card.sessionId || checking.get(card.id)) return;
      await board.follow(card.sessionId, "running");
      await follow(card.sessionId, "review");
    };
    const startWaiting = createAutoStart(
      () => invoke<ReadyCard[]>("ready_cards", { open: board.project() }),
      ({ card, blocker }) => queue.add(card, { blocker }),
    );
    const queueNews: QueueNews = {
      started: ({ card, project }, sessionId, blocker) =>
        post(startedByItself(card, sessionId, projectFor(project).name, blocker)),
      failed: ({ card, project }, reason) => post(couldntStart(card, project, projectFor(project).name, reason)),
    };
    // Pausing the line also keeps cards that wait for a plan limit from carrying on after it.
    holdResumes(async (id) => !queue.settings.value().starting && !!(await board.cardForSession(id)));
    ctx.track(toDisposable(() => holdResumes(() => false)));
    shareRoom({
      hasRoom: (starting) => hasRoom(queue.running() + starting, queue.settings.value().atOnce),
      planHeld: () => queue.holds().length > 0,
    });
    ctx.track(
      ctx.events.on("sidecar.event", ({ payload: event }) => {
        if (event.type !== "session.message" || event.payload.message.type !== "rate_limit_event") return;
        queue.setPaidUsage(!!event.payload.message.rate_limit_info.isUsingOverage);
      }),
    );
    const withCard = async (sessionId: string, run: (card: Card) => unknown) => {
      const card = await board.cardForSession(sessionId);
      if (card) await run(card);
    };

    // A session's first state is only noted: history loaded on opening it is not news.
    const seen = new Map<string, ColumnId>();
    createRoot((dispose) => {
      createEffect(() => {
        for (const id of sessionIds()) {
          const column = columnFor(sessionPhaseOf(id));
          if (!column) continue;
          const before = seen.get(id);
          seen.set(id, column);
          if (before && before !== column) void follow(id, column).catch(() => board.reload());
        }
      });
      // Looked at again whenever a card of any project may have finished, or another project opens.
      createEffect(
        on([board.changes, board.project], () => {
          void Promise.all([startWaiting(), queue.refresh()]).catch((reason) => board.setFailure(String(reason)));
        }),
      );
      createEffect(() => {
        const next = queue.next();
        if (!next) return;
        untrack(() =>
          startQueued(next, queueNews).catch((reason) => {
            queue.skip(next.card.id);
            board.setFailure(String(reason));
          }),
        );
      });
      const atLimit = new Map<string, boolean>();
      createEffect(() => {
        for (const id of sessionIds()) {
          const waiting = !!sessionLimit(id);
          if (waiting === (atLimit.get(id) ?? false)) continue;
          atLimit.set(id, waiting);
          void board.waits(id, waiting).catch(() => {});
        }
      });
      const sentCost = new Map<string, number>();
      createEffect(() => {
        for (const id of sessionIds()) {
          const cost = sessionCost(id);
          if (!cost || sentCost.get(id) === cost) continue;
          sentCost.set(id, cost);
          void board.recordCost(id, cost).catch(() => {});
        }
      });
      ctx.track(toDisposable(dispose));
    });

    ctx.registerPage({ id: "board", title: "Board", component: BoardPage, hidesSidebar: true });
    ctx.registerPane({ id: "plan", title: "Plan", icon: PlanIcon, component: PlanPane, place: "center" });
    ctx.registerPage({ id: "board.card", title: "Task", component: CardBar, sidebar: CardList, aboveWorkspace: true });
    ctx.registerCommand({
      id: "board.openCard",
      title: "Open a task with its chat, changes and terminal",
      category: "Board",
      run: ({ cardId }: { cardId: number }) => {
        const card = board.cards().find((other) => other.id === cardId);
        if (card) return openCard(card);
      },
    });
    ctx.registerCommand({
      id: "board.ownsSession",
      title: "Whether a session belongs to a board task",
      category: "Board",
      run: ({ sessionId }: { sessionId: string }) => board.cardForSession(sessionId).then((card) => !!card),
    });
    ctx.registerCommand({
      id: "board.openSession",
      title: "Open the task a session belongs to",
      category: "Board",
      run: ({ sessionId }: { sessionId: string }) => withCard(sessionId, openCard),
    });
    ctx.registerCommand({
      id: "board.approvePlan",
      title: "Approve a task's plan",
      category: "Board",
      run: ({ sessionId }: { sessionId: string }) =>
        withCard(sessionId, (card) => {
          const phase = sessionPhaseOf(sessionId);
          return phase?.kind === "plan" ? approvePlan(card, phase) : openCard(card);
        }),
    });
    ctx.registerCommand({
      id: "board.fixChecks",
      title: "Ask a task's agent to fix its failed checks",
      category: "Board",
      run: ({ sessionId }: { sessionId: string }) => withCard(sessionId, fixWithAgent),
    });
    ctx.registerCommand({
      id: "board.runChecks",
      title: "Run a task's checks again",
      category: "Board",
      run: ({ sessionId }: { sessionId: string }) => withCard(sessionId, checkAgain),
    });
    ctx.registerCommand({
      id: "board.stopCard",
      title: "Stop a task's agent, setup or checks",
      category: "Board",
      run: ({ sessionId }: { sessionId: string }) => withCard(sessionId, stopCard),
    });
    ctx.registerCommand({
      id: "board.retryStart",
      title: "Try again to start a task that couldn't",
      category: "Board",
      run: async ({ path, cardId }: { path: string; cardId: number }) => {
        const card = (await invoke<Card[]>("list_cards", { project: path })).find((other) => other.id === cardId);
        if (card?.startFailure) await retryStart(card, path);
      },
    });
    ctx.registerCommand({
      id: "board.showProject",
      title: "Show a project's board",
      category: "Board",
      run: async ({ path }: { path: string }) => {
        await executeCommand("project.switch", { path });
        await executeCommand("board.show");
      },
    });
    ctx.registerCommand({
      id: "board.openPullRequest",
      title: "Open a pull request for this task",
      description: "Claude drafts the description; you push and open it",
      category: "Board",
      palette: true,
      keybinding: "Ctrl+Shift+P",
      enabled: () => {
        const card = board.opened();
        return activePage.get() === "board.card" && !!card && canOpenPull(card);
      },
      run: () => {
        const card = board.opened();
        if (card && canOpenPull(card)) openPullFor(card);
      },
    });
    ctx.registerCommand({
      id: "board.openSessionPull",
      title: "Open a pull request for a session",
      category: "Board",
      run: async (work: SessionPull) => {
        const { sessionId, folder } = work;
        const card = await board.cardForSession(sessionId).catch(() => null);
        setOpeningPull({
          ...work,
          titleFrom: "From the session",
          issue: card?.issueNumber ?? null,
          async onOpened(repo, number) {
            if (card && card.pullNumber === null) await board.savePull(card.id, repo, number);
            await sessionPulls.link(folder, { sessionId, repo, number }, "opened");
          },
        });
      },
    });
    ctx.registerOverlay({ id: "board.pull", component: PullOverlay });
    ctx.registerCommand({
      id: "board.startFromIssue",
      title: "Start an agent on this issue",
      category: "Board",
      run: (issue: IssueToStart) => setStartingIssue(issue),
    });
    ctx.registerOverlay({ id: "board.issue", component: IssueOverlay });
    ctx.registerCommand({
      id: "board.moveSession",
      title: "Make a task of a session",
      category: "Board",
      run: (session: SessionSummary) => setMovingSession(session),
    });
    ctx.registerOverlay({ id: "board.moveSession", component: () => MoveSessionOverlay({ settle: follow }) });
    ctx.registerOverlay({ id: "board.startOver", component: StartOverOverlay });
    ctx.registerCommand({
      id: "board.editChecks",
      title: "Edit the quality checks",
      description: "The commands a task must pass before it reaches Review",
      category: "Board",
      palette: true,
      enabled: () => !!board.project(),
      run: () => invoke("edit_checks", { repo: board.project() }),
    });
    ctx.registerCommand({
      id: "board.pauseQueue",
      title: "Pause waiting cards",
      description: "Nothing on the board starts by itself until you go on",
      category: "Board",
      palette: true,
      enabled: () => queue.settings.value().starting,
      run: () => queue.settings.update({ starting: false }),
    });
    ctx.registerCommand({
      id: "board.resumeQueue",
      title: "Go on with waiting cards",
      category: "Board",
      palette: true,
      enabled: () => !queue.settings.value().starting,
      run: () => queue.settings.update({ starting: true }),
    });
    ctx.registerCommand({
      id: "board.show",
      title: "Show the board",
      category: "Board",
      palette: true,
      icon: BoardIcon,
      run: () => {
        if (!onBoard()) toggle();
      },
    });
    ctx.registerActivityBarItem({
      id: "board",
      title: "Board",
      icon: BoardIcon,
      order: 5,
      command: "board.show",
      active: shown,
      run: toggle,
    });
  },
};
