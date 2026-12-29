import type { ExternalThread } from "../session/comments";

export interface Credit {
  id: number;
  name: string;
}

export interface ThreadComment {
  id: string;
  author: string;
  /** Who to credit for a change they suggested. Null for apps and deleted accounts. */
  credit: Credit | null;
  body: string;
  createdAt: string;
}

export interface ReviewThread {
  id: string;
  path: string;
  side: "old" | "new";
  line: number;
  startLine: number;
  /** The code the thread is about, when GitHub sent all of it. */
  code: string[] | null;
  outdated: boolean;
  resolved: boolean;
  resolvedBy: string | null;
  canReply: boolean;
  canResolve: boolean;
  canUnresolve: boolean;
  comments: ThreadComment[];
}

export interface Threads {
  viewer: string;
  threads: ReviewThread[];
}

/** Open threads per file, for the file list. */
export function openByFile(threads: ReviewThread[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const thread of threads) if (!thread.resolved) counts.set(thread.path, (counts.get(thread.path) ?? 0) + 1);
  return counts;
}

export function threadSummary(threads: ReviewThread[]) {
  const open = threads.filter((thread) => !thread.resolved).length;
  const resolved = threads.length - open;
  const parts = [];
  if (resolved) parts.push(`${resolved} resolved`);
  if (open) parts.push(`${open} open ${open === 1 ? "thread" : "threads"}`);
  else if (resolved) parts[0] += resolved === 1 ? " thread" : " threads";
  return parts.join(", ");
}

/** Where the diff places each thread of one file; the page draws them by key. */
export function placedThreads(threads: ReviewThread[], path: string): ExternalThread[] {
  return threads
    .filter((thread) => thread.path === path)
    .map((thread, order) => ({
      kind: "external",
      key: thread.id,
      side: thread.side,
      line: thread.line,
      version: `${thread.resolved}:${thread.comments.length}`,
      order,
    }));
}

export const personName = (login: string, viewer: string) => (login === viewer ? "You" : login);

export const initial = (name: string) => (name.charAt(0) || "?").toUpperCase();

/** A comment's first line without Markdown marks, for a one-line preview. */
export const firstLine = (body: string) =>
  (body.split(/\r?\n/).find((line) => line.trim()) ?? "")
    .replace(/^\s*(?:>\s*)+|^\s*#+\s+/, "")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__|~~)(.+?)\1/g, "$2")
    .replace(/(^|\W)[*_](\S(?:.*?\S)?)[*_](?=\W|$)/g, "$1$2")
    .replace(/`([^`]*)`/g, "$1")
    .trim();
