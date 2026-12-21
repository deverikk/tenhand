import { invoke } from "@tauri-apps/api/core";
import { createEffect, createRoot } from "solid-js";
import { activePage, toDisposable, type Feature } from "../../core";
import { sessionCost, sessionIds, sessionPhaseOf } from "../session";
import { board } from "./cards";
import { runGate } from "./gate";
import { columnFor, type ColumnId } from "./columns";
import { BoardPage } from "./BoardPage";
import { CardBar, CardList } from "./CardView";
import { PlanPane } from "./PlanPane";
import { openCard } from "./openCard";
import { BoardIcon, PlanIcon } from "./icons";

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

    // A finished run passes the project's checks before it reaches Review.
    const follow = async (sessionId: string, column: ColumnId) => {
      if (column === "review") {
        const card = await board.cardForSession(sessionId);
        if (card && (await runGate(card)) === "failed") column = "needs-you";
      }
      const moved = await board.follow(sessionId, column);
      if (moved) await board.refreshFiles(moved.id);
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
      id: "board.editChecks",
      title: "Edit the quality checks",
      description: "The commands a task must pass before it reaches Review",
      category: "Board",
      palette: true,
      enabled: () => !!board.project(),
      run: () => invoke("edit_checks", { repo: board.project() }),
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
