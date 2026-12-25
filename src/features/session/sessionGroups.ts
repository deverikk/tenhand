import type { SessionSummary } from "./history";
import type { SessionState } from "./sessionFilter";

export interface SessionGroup {
  name: string;
  sessions: SessionSummary[];
}

/** The groups the sessions are in, by name. */
export function groupsOf(sessions: SessionSummary[]): SessionGroup[] {
  const groups = new Map<string, SessionSummary[]>();
  for (const session of sessions) {
    if (session.group) groups.set(session.group, [...(groups.get(session.group) ?? []), session]);
  }
  return [...groups]
    .map(([name, sessions]) => ({ name, sessions }))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base", numeric: true }));
}

export const tidyName = (name: string) => name.trim().replace(/\s+/g, " ");

/** The group that has this name already, whatever its capitals. */
export const namedLike = (groups: SessionGroup[], name: string) =>
  groups.find((group) => group.name.toLowerCase() === tidyName(name).toLowerCase())?.name;

export interface GroupedList {
  /** Sessions, and the names of groups where their first session would be. */
  items: (SessionSummary | string)[];
  groups: Map<string, SessionSummary[]>;
}

export function groupList(tops: SessionSummary[]): GroupedList {
  const items: GroupedList["items"] = [];
  const groups: GroupedList["groups"] = new Map();
  for (const session of tops) {
    const { group } = session;
    if (!group) items.push(session);
    else if (groups.has(group)) groups.get(group)!.push(session);
    else {
      items.push(group);
      groups.set(group, [session]);
    }
  }
  return { items, groups };
}

const MARKS: SessionState[] = ["needsYou", "failed", "running", "unread"];

/** The one mark a folded group shows for everything in it. */
export const groupMark = (states: SessionState[][]) => MARKS.find((mark) => states.some((one) => one.includes(mark)));
