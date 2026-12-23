import { sessionTitle, type SessionSummary } from "./history";
import { finished, known, type SessionPull } from "./pullMarks";

const DAY = 24 * 60 * 60_000;

/** 0 never archives a quiet session. */
export const QUIET_CHOICES = [0, 7, 14, 30, 90];

export interface ArchiveSettings {
  afterMerge: boolean;
  /** Merges from before this moment don't count, so turning it on never empties a list. */
  mergedSince: number;
  quietDays: number;
  /** Whether you agreed to archiving quiet sessions with this many days. */
  agreed: boolean;
  tell: boolean;
}

export function parseArchiveSettings(raw: string | null, now = Date.now()): ArchiveSettings {
  let stored: Partial<ArchiveSettings> = {};
  try {
    stored = JSON.parse(raw ?? "{}") ?? {};
  } catch {
    // A damaged value falls back to the defaults.
  }
  return {
    afterMerge: typeof stored.afterMerge === "boolean" ? stored.afterMerge : true,
    mergedSince: typeof stored.mergedSince === "number" ? stored.mergedSince : now,
    quietDays: QUIET_CHOICES.includes(stored.quietDays as number) ? (stored.quietDays as number) : 14,
    agreed: stored.agreed === true,
    tell: typeof stored.tell === "boolean" ? stored.tell : true,
  };
}

export const isQuiet = (session: SessionSummary, days: number, now: number) =>
  days > 0 && now - Math.max(session.updatedAt, session.pickedUpAt ?? 0) >= days * DAY;

/** Whether its pull requests are all done, with one merged since it was last given something to do. */
export function mergedSincePickedUp(session: SessionSummary, pulls: SessionPull[], since: number) {
  if (!pulls.length || !pulls.every((pull) => known(pull) && finished(pull))) return false;
  const after = Math.max(since, session.pickedUpAt ?? 0);
  return pulls.some((pull) => pull.mark?.state === "merged" && Date.parse(pull.mark.at) > after);
}

export interface Picked {
  merged: string[];
  quiet: string[];
}

/** The sessions that are due, apart from what only the database and git know about them. */
export function pickDue(
  sessions: SessionSummary[],
  settings: ArchiveSettings,
  now: number,
  pullsOf: (sessionId: string) => SessionPull[],
  inUse: (sessionId: string) => boolean,
): Picked {
  const picked: Picked = { merged: [], quiet: [] };
  for (const session of sessions) {
    if (session.archivedAt || session.pinned || session.unread || inUse(session.id)) continue;
    if (settings.afterMerge && mergedSincePickedUp(session, pullsOf(session.id), settings.mergedSince))
      picked.merged.push(session.id);
    else if (isQuiet(session, settings.quietDays, now)) picked.quiet.push(session.id);
  }
  return picked;
}

export const archivedText = (sessions: SessionSummary[]) =>
  sessions.length === 1 ? `Archived “${sessionTitle(sessions[0])}”` : `${sessions.length} sessions archived`;

export function reasonText({ merged, quiet }: Picked, days: number) {
  const reasons = [
    merged.length && (merged.length === 1 && !quiet.length ? "Its pull request merged" : "Pull request merged"),
    quiet.length && `Quiet for ${days} days`,
  ].filter(Boolean);
  return reasons.join(" · ");
}

export function archivedOn(then: number, now: number) {
  const [day, today] = [new Date(then), new Date(now)];
  if (day.toDateString() === today.toDateString()) return "Today";
  const sameYear = day.getFullYear() === today.getFullYear();
  return day.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    ...(sameYear ? {} : { year: "numeric" }),
  });
}
