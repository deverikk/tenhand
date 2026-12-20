export type CommentSide = "old" | "new";

export type CommentStatus = "pending" | "sent" | "addressed";

export interface ReviewComment {
  id: number;
  sessionId: string;
  file: string;
  side: CommentSide;
  line: number;
  endLine: number;
  snippet: string;
  body: string;
  status: CommentStatus;
  reply: string | null;
  createdAt: number;
}

export interface NewComment {
  sessionId: string;
  file: string;
  side: CommentSide;
  line: number;
  endLine: number;
  snippet: string;
  body: string;
}

export interface CommentTarget {
  side: CommentSide;
  line: number;
  endLine: number;
  snippet: string;
}

/** A thread kept somewhere else, such as on GitHub: the diff only places it, and the page draws it. */
export interface ExternalThread {
  kind: "external";
  key: string;
  side: CommentSide;
  line: number;
  version: string;
  order: number;
}

export type Thread =
  { kind: "comment"; comment: ReviewComment } | { kind: "draft"; target: CommentTarget } | ExternalThread;

export const lineLabel = (line: number, endLine: number) =>
  endLine > line ? `on lines ${line}–${endLine}` : `on line ${line}`;

export const STATUS_LABEL: Record<CommentStatus, string> = {
  pending: "Not sent yet",
  sent: "With the agent",
  addressed: "Addressed",
};

export function countByFile(comments: ReviewComment[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const comment of comments) counts.set(comment.file, (counts.get(comment.file) ?? 0) + 1);
  return counts;
}

export function threadsFor(
  comments: ReviewComment[],
  file: string,
  draft: (CommentTarget & { file: string }) | null,
): Thread[] {
  const threads: Thread[] = comments
    .filter((comment) => comment.file === file)
    .map((comment) => ({ kind: "comment", comment }));
  if (draft?.file === file) threads.push({ kind: "draft", target: draft });
  return threads;
}

export const threadLine = (thread: Thread) =>
  thread.kind === "comment" ? thread.comment.endLine : thread.kind === "draft" ? thread.target.endLine : thread.line;

export const threadSide = (thread: Thread) =>
  thread.kind === "comment" ? thread.comment.side : thread.kind === "draft" ? thread.target.side : thread.side;

export const threadKey = (thread: Thread) =>
  thread.kind === "comment" ? `c${thread.comment.id}` : thread.kind === "draft" ? "draft" : `x${thread.key}`;

export const threadVersion = (thread: Thread) =>
  thread.kind === "comment"
    ? `${thread.comment.status}:${thread.comment.body}`
    : thread.kind === "external"
      ? thread.version
      : "";

export const threadOrder = (thread: Thread) =>
  thread.kind === "comment" ? thread.comment.id : thread.kind === "external" ? thread.order : Number.MAX_SAFE_INTEGER;

/** A line number from before the file last changed may point past its end. */
export const clampLine = (line: number, lines: number) => Math.min(Math.max(1, line), Math.max(1, lines));

export interface Chunk {
  fromA: number;
  toA: number;
  fromB: number;
  toB: number;
}

/**
 * Where a line of the old file lands in the new one, for the unified view, which only has the new
 * file's lines. Lines inside a change land on its last new line.
 */
export function newLineFor(oldLine: number, chunks: Chunk[]): number {
  let shift = 0;
  for (const chunk of chunks) {
    if (oldLine < chunk.fromA) break;
    if (oldLine <= chunk.toA) return Math.max(chunk.fromB, chunk.toB);
    shift = chunk.toB - chunk.toA;
  }
  return oldLine + shift;
}

/** The same unchanged line on the other side of a split diff, or null when the line is part of a change. */
export function pairedLine(line: number, side: CommentSide, chunks: Chunk[]): number | null {
  let shift = 0;
  for (const chunk of chunks) {
    const [from, to] = side === "old" ? [chunk.fromA, chunk.toA] : [chunk.fromB, chunk.toB];
    if (line < from) break;
    if (line <= to) return null;
    shift = side === "old" ? chunk.toB - chunk.toA : chunk.toA - chunk.toB;
  }
  return line + shift;
}

const fence = (code: string) => {
  const longest = Math.max(2, ...[...code.matchAll(/`+/g)].map((run) => run[0].length));
  return "`".repeat(longest + 1);
};

const where = (comment: ReviewComment) =>
  `${comment.file}, ${comment.endLine > comment.line ? `lines ${comment.line}–${comment.endLine}` : `line ${comment.line}`}` +
  (comment.side === "old" ? " of the old version (removed or changed)" : "");

/** One message for the agent, with each comment's place, the code it points at and the note. */
export function commentsMessage(comments: ReviewComment[]): string {
  const items = comments.map((comment, index) => {
    const code = comment.snippet.trimEnd();
    const quoted = code ? `\n${fence(code)}\n${code}\n${fence(code)}` : "";
    return `${index + 1}. [#${comment.id}] ${where(comment)}${quoted}\n${comment.body}`;
  });
  return [
    `I reviewed your changes and left ${comments.length === 1 ? "a comment" : `${comments.length} comments`}. Please address ${comments.length === 1 ? "it" : "each one"}.`,
    "",
    items.join("\n\n"),
    "",
    "When you're done, end your reply with one line per comment saying what you did, like this:",
    "[#12] Capped the results at 20 and added a test.",
  ].join("\n");
}

/** The agent's "[#id] what it did" lines; the last one wins when an id repeats. */
export function parseReplies(text: string): { id: number; text: string }[] {
  const replies = new Map<number, string>();
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*(?:[-*]\s*)?\[#(\d+)\]\s*(.+?)\s*$/.exec(line);
    if (match) replies.set(Number(match[1]), match[2]);
  }
  return [...replies].map(([id, reply]) => ({ id, text: reply }));
}
