import { sessionTitle, timeAgo, type SessionSummary } from "./history";
import { formatCost } from "./usage";

const DAY = 24 * 60 * 60_000;

export const STATES = ["needsYou", "running", "failed", "unread"] as const;
export type SessionState = (typeof STATES)[number];
export const STATE_LABELS: Record<SessionState, string> = {
  needsYou: "Needs you",
  running: "Running",
  failed: "Failed",
  unread: "Unread",
};

export const AGES = ["today", "week", "month", "older"] as const;
export type SessionAge = (typeof AGES)[number];
export const AGE_LABELS: Record<SessionAge, string> = {
  today: "Today",
  week: "Last 7 days",
  month: "Last 30 days",
  older: "Older than 30 days",
};

export const SORTS = ["active", "created", "cost", "name"] as const;
export type SessionSort = (typeof SORTS)[number];
export const SORT_LABELS: Record<SessionSort, string> = {
  active: "Last active",
  created: "Created",
  cost: "Cost",
  name: "Name",
};

export interface SessionFilter {
  states: SessionState[];
  /** Part of a branch's name. */
  branch: string;
  age: SessionAge | null;
}

export const NO_FILTER: SessionFilter = { states: [], branch: "", age: null };

export const filterParts = ({ states, branch, age }: SessionFilter) => [
  ...STATES.filter((state) => states.includes(state)).map((state) => STATE_LABELS[state]),
  ...(branch.trim() ? [branch.trim()] : []),
  ...(age ? [AGE_LABELS[age]] : []),
];

export const isFiltered = (filter: SessionFilter) => filterParts(filter).length > 0;

export function toggleState(filter: SessionFilter, state: SessionState): SessionFilter {
  const { states } = filter;
  return { ...filter, states: states.includes(state) ? states.filter((one) => one !== state) : [...states, state] };
}

const isAge = (then: number, age: SessionAge, now: number) => {
  if (age === "today") return new Date(then).toDateString() === new Date(now).toDateString();
  if (age === "older") return now - then > 30 * DAY;
  return now - then <= (age === "week" ? 7 : 30) * DAY;
};

export const matchesFilter = (session: SessionSummary, states: SessionState[], filter: SessionFilter, now: number) =>
  (!filter.states.length || filter.states.some((state) => states.includes(state))) &&
  (session.branch ?? "").toLowerCase().includes(filter.branch.trim().toLowerCase()) &&
  (!filter.age || isAge(session.updatedAt, filter.age, now));

const ORDERS: Record<SessionSort, (a: SessionSummary, b: SessionSummary) => number> = {
  active: (a, b) => b.updatedAt - a.updatedAt,
  created: (a, b) => b.createdAt - a.createdAt,
  cost: (a, b) => b.costUsd - a.costUsd,
  name: (a, b) =>
    sessionTitle(a).localeCompare(sessionTitle(b), undefined, { sensitivity: "base", numeric: true }) ||
    b.updatedAt - a.updatedAt,
};

export const sortSessions = (sessions: SessionSummary[], sort: SessionSort | null) =>
  sort ? [...sessions].sort(ORDERS[sort]) : sessions;

/** What the list is sorted by, for the end of a row. */
export function sortFigure(session: SessionSummary, sort: SessionSort | null, now: number) {
  if (sort === "active") return timeAgo(session.updatedAt, now);
  if (sort === "cost") return session.costUsd ? formatCost(session.costUsd) : "";
  if (sort !== "created") return "";
  const created = new Date(session.createdAt);
  const sameYear = created.getFullYear() === new Date(now).getFullYear();
  return created.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    ...(sameYear ? {} : { year: "numeric" }),
  });
}

/** The branches the sessions work on, by name. */
export const branchesOf = (sessions: SessionSummary[]) =>
  [...new Set(sessions.flatMap((session) => session.branch ?? []))].sort((a, b) =>
    a.localeCompare(b, undefined, { sensitivity: "base", numeric: true }),
  );

const NOTHING: Record<SessionState, string> = {
  needsYou: "Nothing needs you",
  running: "Nothing is running",
  failed: "Nothing failed",
  unread: "Nothing is unread",
};

export function nothingText(filter: SessionFilter, project: string | null) {
  const only = filter.states.length === 1 && !filter.age && !filter.branch.trim();
  return (only ? NOTHING[filter.states[0]] : "No sessions match") + (project ? ` in ${project}` : "");
}

export interface SessionOrders {
  /** By project, only where one was picked. */
  orders: Record<string, SessionSort>;
}

export function parseSessionOrders(raw: string | null): SessionOrders {
  try {
    const stored: unknown = JSON.parse(raw ?? "{}")?.orders;
    const orders = Object.entries(stored ?? {}).filter(([, sort]) => SORTS.includes(sort as SessionSort));
    return { orders: Object.fromEntries(orders) };
  } catch {
    return { orders: {} };
  }
}
