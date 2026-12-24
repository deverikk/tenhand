import { timeOfDay } from "../../core/clock";

const PAUSE_MS = 6 * 60 * 60 * 1000;
const day = (at: number) => new Date(at).toDateString();

interface Times {
  sentAt?: number;
  repliedAt?: number;
}

function dayName(at: number, now: number): string {
  if (day(at) === day(now)) return "Today";
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  if (day(at) === yesterday.toDateString()) return "Yesterday";
  const year = new Date(at).getFullYear() === new Date(now).getFullYear() ? undefined : "numeric";
  return new Date(at).toLocaleDateString([], { weekday: "long", day: "numeric", month: "long", year });
}

/** What the line above a message says when it starts a new day, or follows a long pause. */
export function dayMark(turn: Times, before: Times | undefined, now: number): string | null {
  const { sentAt } = turn;
  if (sentAt === undefined) return null;
  const last = before?.repliedAt ?? before?.sentAt;
  if (last === undefined) return !before && day(sentAt) !== day(now) ? dayName(sentAt, now) : null;
  if (day(before?.sentAt ?? last) !== day(sentAt)) return dayName(sentAt, now);
  return sentAt - last > PAUSE_MS ? `${dayName(sentAt, now)}, ${timeOfDay(sentAt)}` : null;
}
