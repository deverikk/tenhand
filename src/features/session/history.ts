import { baseName, projectFolder } from "./paths";

export type Outcome = "completed" | "stopped" | "failed";

export interface SessionSummary {
  id: string;
  title: string | null;
  folder: string | null;
  worktree: string | null;
  /** The branch of its worktree. */
  branch: string | null;
  parent: string | null;
  port: number | null;
  outcome: Outcome | null;
  /** It has cost as much as it may, so it waits for a higher limit. */
  limitReached: boolean;
  pinned: boolean;
  /** It finished while you were elsewhere. */
  unread: boolean;
  /** The heading it is under in the list. */
  group: string | null;
  archivedAt: number | null;
  /** When it was last given a prompt or brought back from the archive. */
  pickedUpAt: number | null;
  createdAt: number;
  updatedAt: number;
  costUsd: number;
  /** A card on the board follows it. */
  onBoard: boolean;
}

export const sessionTitle = (session: Pick<SessionSummary, "title">) => session.title?.trim() || "Untitled session";

export const sessionPlace = (session: { folder: string | null }) => {
  const folder = projectFolder(session.folder);
  return folder ? baseName(folder) : "No folder";
};

/** Keeps the objects of sessions that stayed the same, so their rows and the focus in them stay too. */
export const keepUnchanged = (before: SessionSummary[], after: SessionSummary[]) => {
  const known = new Map(before.map((session) => [session.id, session]));
  return after.map((session) => {
    const old = known.get(session.id);
    return old && JSON.stringify(old) === JSON.stringify(session) ? old : session;
  });
};

export function deleteWarning(session: SessionSummary) {
  return session.folder
    ? "Its conversation and Claude Code's transcript are removed from this computer. Files it changed stay as they are."
    : "Its conversation, Claude Code's transcript and its scratch folder are removed from this computer. This can't be undone.";
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export function timeAgo(then: number, now: number) {
  const elapsed = Math.max(0, now - then);
  if (elapsed < MINUTE) return "Just now";
  if (elapsed < HOUR) return `${Math.floor(elapsed / MINUTE)} min ago`;
  if (elapsed < DAY) return `${Math.floor(elapsed / HOUR)} h ago`;
  if (elapsed < 7 * DAY) return `${Math.floor(elapsed / DAY)} d ago`;
  const date = new Date(then);
  const sameYear = date.getFullYear() === new Date(now).getFullYear();
  return date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    ...(sameYear ? {} : { year: "numeric" }),
  });
}

export interface SearchHit {
  id: string;
  title: string;
  snippet: string;
  folder: string | null;
  archived: boolean;
  updatedAt: number;
}

export interface Marked {
  text: string;
  match: boolean;
}

// Search marks each match with \u0002 before it and \u0003 after it.
export function markedParts(text: string): Marked[] {
  const parts: Marked[] = [];
  for (const [index, piece] of text.split(/[\u0002\u0003]/).entries()) {
    if (piece) parts.push({ text: piece, match: index % 2 === 1 });
  }
  return parts;
}

export const hasMatch = (text: string) => text.includes("\u0002");
