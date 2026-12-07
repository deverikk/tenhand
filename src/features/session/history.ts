import { baseName } from "./paths";

export type Outcome = "completed" | "stopped" | "failed";

export interface SessionSummary {
  id: string;
  title: string | null;
  folder: string | null;
  outcome: Outcome | null;
  updatedAt: number;
}

export const sessionTitle = (session: SessionSummary) => session.title?.trim() || "Untitled session";

export const sessionPlace = (session: SessionSummary) => (session.folder ? baseName(session.folder) : "No folder");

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
