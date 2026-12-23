import { commentsMessage, type ReviewComment } from "../session/comments";

/** What you said when you sent a card back. */
export interface CardNote {
  text: string;
  /** Your comments on the changes that went along, each with its file. */
  comments: string[];
}

const isNote = (value: unknown): value is CardNote =>
  typeof value === "object" &&
  value !== null &&
  typeof (value as CardNote).text === "string" &&
  Array.isArray((value as CardNote).comments);

export function savedNotes(card: { notes: string | null }): CardNote[] {
  try {
    const saved: unknown = JSON.parse(card.notes ?? "[]");
    return Array.isArray(saved) ? saved.filter(isNote) : [];
  } catch {
    return [];
  }
}

export const roundOf = (card: { notes: string | null }) => savedNotes(card).length + 1;

const ROUNDS_BEFORE_FRESH_TRY = 3;

/** By then a fresh try is often quicker than one more note. */
export const offersStartOver = (card: { notes: string | null }) => roundOf(card) >= ROUNDS_BEFORE_FRESH_TRY;

export const commentCount = (count: number) => `${count} ${count === 1 ? "comment" : "comments"} on the changes`;

export const noteFor = (text: string, comments: ReviewComment[]): CardNote => ({
  text: text.trim(),
  comments: comments.map((comment) => `${comment.file}: ${comment.body}`),
});

/** What the agent is told; the comments keep their places in the code. */
export const sendBackMessage = (text: string, comments: ReviewComment[]) =>
  [text.trim(), comments.length ? commentsMessage(comments) : ""].filter(Boolean).join("\n\n");

/** The note the agent reads now, given the message it works on; null when that is another one. */
export function noteBeingRead(card: { notes: string | null }, message: string | null): string | null {
  const last = savedNotes(card).at(-1);
  if (!last || message === null || !message.startsWith(last.text)) return null;
  return last.text || commentCount(last.comments.length);
}

const EARLIER = "An earlier try was sent back with these notes:";

/** The task with what went wrong before, for an agent that starts from nothing. */
export function taskWithNotes(task: string, notes: CardNote[]): string {
  const lines = notes
    .flatMap((note) => [note.text, ...note.comments])
    .filter(Boolean)
    .map((line) => `- ${line.replace(/\n/g, "\n  ")}`);
  if (!lines.length) return task;
  return [task, ...(task.includes(EARLIER) ? [] : ["", EARLIER]), ...lines].join("\n");
}
