import type { SessionMode } from "../session";

export interface Hours {
  from: string;
  to: string;
}

export interface Loop {
  name: string;
  prompt: string;
  check?: string;
  /** In minutes. */
  every: number;
  hours?: Hours;
  budgetPerDay?: number;
  session: "new" | "same";
  atOnce: number;
  worktree: boolean;
  model?: string;
  effort?: string;
  permissionMode?: SessionMode;
  needs?: { name: string; lastsHours: number }[];
}

export interface Need {
  name: string;
  lastsHours: number;
  renewedAt: number | null;
}

/** What a yes covers. */
export type Approved = Pick<Loop, "prompt" | "worktree"> & {
  check: string | null;
  permissionMode: string | null;
  budgetPerDay: number | null;
};

export interface Listed extends Omit<Loop, "needs"> {
  needs: Need[];
  allowed: boolean;
  allowedBefore: Partial<Approved> | null;
  on: boolean;
  nextAt: number | null;
  sessionId: string | null;
  note: string | null;
  strikes: number;
  notes: string;
  spentToday: number;
}

export interface Item {
  id: string;
  title: string;
  why: string;
}

export interface Pass {
  id: number;
  kind: "idle" | "work";
  itemId: string | null;
  title: string;
  summary: string;
  sessionId: string | null;
  outcome: "done" | "failed" | "stopped" | null;
  costUsd: number;
  at: number;
  endedAt: number | null;
}

export type OpenPass = Pass & { folder: string; loop: string };

export interface Change {
  id: number;
  sessionId: string | null;
  at: number;
  what: string;
  where: string;
  link: string | null;
}

export const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** Failures in a row after which a loop waits for you. */
export const MOST_STRIKES = 3;
/** The part of the plan, in percent, after which loops leave the rest to you. */
export const PLAN_SHARE = 90;
const MOST_TRIES = 3;
/** Marks a failure of Claude's work, as the check has failures of its own. */
const WORK_FAILED = "Claude couldn't finish: ";

export const workFailed = (reason: string) => WORK_FAILED + reason;
export const isWorkFailure = (note: string | null) => !!note?.startsWith(WORK_FAILED);

/** That time of the given day. */
export const at = (time: string, day: number) => {
  const [hour, minute] = time.split(":").map(Number);
  return new Date(day).setHours(hour, minute, 0, 0);
};

/** When its hours begin again, or null when it is inside them. */
export function opensAt(hours: Hours | undefined, now: number): number | null {
  if (!hours) return null;
  const [from, to] = [at(hours.from, now), at(hours.to, now)];
  const inside = from < to ? now >= from && now < to : now >= from || now < to;
  if (inside) return null;
  return now < from ? from : at(hours.from, new Date(now).setHours(36, 0, 0, 0));
}

export const tomorrow = (now: number) => new Date(now).setHours(24, 0, 0, 0);

export const overBudget = (loop: Pick<Listed, "budgetPerDay" | "spentToday">) =>
  loop.budgetPerDay !== undefined && loop.spentToday >= loop.budgetPerDay;

/** When something it needs runs out; one that was never renewed already has. */
export const needEnds = (need: Need) => (need.renewedAt === null ? 0 : need.renewedAt + need.lastsHours * HOUR);
export const endedNeed = (loop: Pick<Listed, "needs">, now: number) =>
  loop.needs.find((need) => needEnds(need) <= now) ?? null;

export const itemLabel = ({ id, title }: Item) =>
  title.includes(id) ? title : `${/^\d+$/.test(id) ? `#${id}` : id} ${title}`;

export type Skipped = "working" | "again" | "tries";

/** Why an item the check still finds isn't taken now. Without this, one that Claude can't solve would cost all day. */
export function skips(id: string, passes: readonly Pass[], now: number, every: number): Skipped | null {
  const mine = passes.filter((pass) => pass.kind === "work" && pass.itemId === id);
  if (mine.some((pass) => pass.endedAt === null)) return "working";
  const ended = mine.map((pass) => pass.endedAt!).filter((time) => now - time < DAY);
  if (ended.length >= MOST_TRIES) return "tries";
  return ended.some((time) => now - time < every * MINUTE) ? "again" : null;
}

/** What the next session is told. */
export function promptFor(loop: Pick<Listed, "prompt" | "notes">, item: Item | null) {
  const { prompt, notes } = loop;
  const fills: Record<string, string> = item ? { id: item.id, title: item.title, why: item.why } : {};
  const filled = prompt.replace(/\{(id|title|why)\}/g, (blank, name: string) => fills[name] ?? blank);
  const parts = [filled];
  if (item && filled === prompt) {
    parts.push(`The work: ${itemLabel(item)}${item.why ? `\nWhy now: ${item.why}` : ""}`);
  }
  if (notes.trim()) parts.push(`Notes from earlier sessions of this loop:\n${notes.trim()}`);
  parts.push(
    "You run in a loop that nobody watches, so only ask when you can't go on without an answer. Call loop_report when you are done.",
  );
  return parts.join("\n\n");
}

export type LoopState =
  | { kind: "allow"; changed: boolean }
  | { kind: "asks"; pass: OpenPass }
  | { kind: "off"; pass: OpenPass | null }
  | { kind: "working"; passes: OpenPass[] }
  | { kind: "checking" }
  | { kind: "stuck" }
  | { kind: "need"; need: Need }
  | { kind: "budget" }
  | { kind: "hours"; until: number }
  | { kind: "plan"; until: number }
  | { kind: "sleeping"; until: number };

export interface Live {
  now: number;
  open: OpenPass[];
  checking: boolean;
  asks(sessionId: string): boolean;
  /** When the plan has room again, or null while it has. */
  planUntil: number | null;
}

/** What keeps a loop that is on from starting anything, if something does. */
export function holdOn(loop: Listed, now: number, planUntil: number | null): LoopState | null {
  if (loop.strikes >= MOST_STRIKES) return { kind: "stuck" };
  const need = endedNeed(loop, now);
  if (need) return { kind: "need", need };
  if (overBudget(loop)) return { kind: "budget" };
  const until = opensAt(loop.hours, now);
  if (until !== null) return { kind: "hours", until };
  return planUntil === null ? null : { kind: "plan", until: planUntil };
}

export function stateOf(loop: Listed, live: Live): LoopState {
  const pass = live.open.find(({ sessionId }) => sessionId && live.asks(sessionId));
  if (pass) return { kind: "asks", pass };
  if (!loop.allowed) return { kind: "allow", changed: !!loop.allowedBefore };
  if (!loop.on) return { kind: "off", pass: live.open[0] ?? null };
  if (live.open.length) return { kind: "working", passes: live.open };
  if (live.checking) return { kind: "checking" };
  return holdOn(loop, live.now, live.planUntil) ?? { kind: "sleeping", until: loop.nextAt ?? live.now };
}

/** A loop from the project's files that you never took up doesn't press for an answer. */
export const needsYou = (state: LoopState, loop: Pick<Listed, "on">) =>
  state.kind === "asks" ||
  state.kind === "stuck" ||
  state.kind === "need" ||
  (state.kind === "allow" && state.changed && loop.on);

export type PassRow = { kind: "work"; pass: Pass } | { kind: "idle"; passes: Pass[] };

/** Checks that found nothing become one row between two pieces of work, newest first. */
export function rowsOf(passes: readonly Pass[]): PassRow[] {
  const rows: PassRow[] = [];
  for (const pass of passes) {
    const last = rows.at(-1);
    if (pass.kind === "work") rows.push({ kind: "work", pass });
    else if (last?.kind === "idle") last.passes.push(pass);
    else rows.push({ kind: "idle", passes: [pass] });
  }
  return rows;
}

export const askingText = (count: number) => (count ? `${count} ${count === 1 ? "needs" : "need"} you` : "");
