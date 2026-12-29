import { createSignal } from "solid-js";
import type { CommentSide, CommentTarget, ReviewComment } from "../session/comments";

/** A line comment that waits on this computer until it goes out with your review. */
export interface PendingComment {
  id: number;
  path: string;
  side: CommentSide;
  line: number;
  endLine: number;
  snippet: string;
  body: string;
  /** The comment of Claude's that this was, when it was one. */
  finding?: number;
}

export type Verdict = "comment" | "approve" | "request";

const KEY = "tenhand.github.pendingReview";

const read = (): Record<string, PendingComment[]> => {
  try {
    return (JSON.parse(localStorage.getItem(KEY) ?? "null") as Record<string, PendingComment[]> | null) ?? {};
  } catch {
    return {};
  }
};

const [all, setAll] = createSignal(read());

const pullKey = (repo: string, number: number) => `${repo}#${number}`;

function save(repo: string, number: number, list: PendingComment[]) {
  const next = { ...all() };
  if (list.length) next[pullKey(repo, number)] = list;
  else delete next[pullKey(repo, number)];
  setAll(next);
  localStorage.setItem(KEY, JSON.stringify(next));
}

export const pendingComments = (repo: string, number: number): PendingComment[] => all()[pullKey(repo, number)] ?? [];

export function addPending(
  repo: string,
  number: number,
  path: string,
  target: CommentTarget,
  body: string,
  finding?: number,
) {
  const list = pendingComments(repo, number);
  const id = Math.max(Date.now(), ...list.map((comment) => comment.id + 1));
  const { side, line, endLine, snippet } = target;
  save(repo, number, [...list, { id, path, side, line, endLine, snippet, body: body.trim(), finding }]);
}

export const editPending = (repo: string, number: number, id: number, body: string) =>
  save(
    repo,
    number,
    pendingComments(repo, number).map((comment) => (comment.id === id ? { ...comment, body: body.trim() } : comment)),
  );

export const removePending = (repo: string, number: number, id: number) =>
  save(
    repo,
    number,
    pendingComments(repo, number).filter((comment) => comment.id !== id),
  );

export const removeSent = (repo: string, number: number, sent: PendingComment[]) =>
  save(
    repo,
    number,
    pendingComments(repo, number).filter((comment) => !sent.some((one) => one.id === comment.id)),
  );

/** Shaped like a local review comment, so the diff draws it with the same card. */
export const asReviewComment = (comment: PendingComment): ReviewComment => ({
  id: comment.id,
  sessionId: "",
  file: comment.path,
  side: comment.side,
  line: comment.line,
  endLine: comment.endLine,
  snippet: comment.snippet,
  body: comment.body,
  status: "pending",
  reply: null,
  createdAt: comment.id,
});

/** Why Submit is off for this verdict, or null when the review can go out. */
export function cantSubmit(verdict: Verdict, body: string, pending: number): string | null {
  if (verdict === "request" && !body.trim()) return "Say what should change.";
  if (verdict === "comment" && !body.trim() && !pending) return "Write a comment first.";
  return null;
}

export const sendsLine = (pending: number) =>
  pending ? `Sends ${pending} pending ${pending === 1 ? "comment" : "comments"}.` : "No line comments.";
