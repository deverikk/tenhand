import { activePage, type Feature } from "../../core";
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
