import { createEffect, createRoot } from "solid-js";
import { activePage, toDisposable, type Feature } from "../../core";
import { sessionCost, sessionIds, sessionPhaseOf } from "../session";
import { board } from "./cards";
import { columnFor, type ColumnId } from "./columns";
import { BoardPage } from "./BoardPage";
import { BoardIcon } from "./icons";

export const boardFeature: Feature = {
  id: "board",
  activate(ctx) {
    let returnTo: string | null = null;
    const shown = () => activePage.get() === "board";
    const toggle = () => {
      if (shown()) return activePage.set(returnTo);
      returnTo = activePage.get();
      activePage.set("board");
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
          if (before && before !== column)
            void board
              .follow(id, column)
              .then((moved) => moved && board.refreshFiles(moved.id))
              .catch(() => board.reload());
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
    ctx.registerCommand({
      id: "board.show",
      title: "Show the board",
      category: "Board",
      palette: true,
      icon: BoardIcon,
      run: () => {
        if (!shown()) toggle();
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
