import { events, executeCommand } from "../../core";
import { tellSession, type ReviewComment } from "../session";
import { board, type Card } from "./cards";
import { noteFor, savedNotes, sendBackMessage } from "./notes";

export const canSendBack = (card: Card) => card.status === "review" && !!card.sessionId;

/** Gives a finished card back to its agent, in the same session, with a note and your unsent comments. */
export async function sendBack(card: Card, text: string, comments: ReviewComment[]) {
  const { sessionId } = card;
  if (!sessionId) return;
  if (comments.length) await executeCommand("review.sendComments", { ids: comments.map(({ id }) => id) });
  try {
    await tellSession(sessionId, sendBackMessage(text, comments), card.permissionMode);
  } catch (error) {
    if (comments.length) await executeCommand("review.settleComments", { sessionId }).catch(() => {});
    throw error;
  } finally {
    if (comments.length) events.emit("review.commentsChanged", { sessionId });
  }
  await board.saveNotes(card.id, [...savedNotes(card), noteFor(text, comments)]);
  await board.follow(sessionId, "running");
}
