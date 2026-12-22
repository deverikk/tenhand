import { activePage, executeCommand, workspace } from "../../core";
import { board, type Card } from "./cards";

/** Shows a started card's session with its changes and a terminal beside it. */
export async function openCard(card: Card) {
  if (!card.sessionId) return;
  board.setOpened(card.id);
  void board.seen(card).catch(() => {});
  await executeCommand("session.show", { sessionId: card.sessionId });
  workspace.open("diff");
  workspace.open("terminal", { below: "diff" });
  workspace.open("chat");
  activePage.set("board.card");
}
