import { createSignal } from "solid-js";
import type { ListError } from "./pulls";

export const PAGE = 50;

export interface Page<T> {
  rows: T[];
  total: number;
  next: string | null;
}

export interface Found<T> {
  rows: T[];
  total: number;
}

interface Row {
  number: number;
  updatedAt: string;
}

export const asError = (reason: unknown): ListError =>
  typeof reason === "object" && reason && "kind" in reason
    ? (reason as ListError)
    : { kind: "failed", message: String(reason) };

/** How many rows a refresh reads so that every loaded row is read again. */
export const readCount = (loaded: number) => Math.max(PAGE, loaded);

export function addRows<T extends Row>(rows: T[], more: T[]): T[] {
  const loaded = new Set(rows.map((row) => row.number));
  return [...rows, ...more.filter((row) => !loaded.has(row.number))];
}

/**
 * Puts a freshly read first page on top of the rows loaded before. Both are newest first, so an older row that
 * should have been on the new page and isn't has left the list.
 */
export function mergeHead<T extends Row>(
  before: Pick<Page<T>, "rows" | "next">,
  head: Pick<Page<T>, "rows" | "next">,
): Pick<Page<T>, "rows" | "next"> {
  const last = head.rows.at(-1);
  const newestBefore = before.rows[0];
  if (!head.next || !last || !newestBefore) return head;
  const missedSome = last.updatedAt > newestBefore.updatedAt;
  if (missedSome) return head;
  const fresh = new Set(head.rows.map((row) => row.number));
  const older = before.rows.filter((row) => !fresh.has(row.number) && row.updatedAt <= last.updatedAt);
  return older.length ? { rows: [...head.rows, ...older], next: before.next } : head;
}

/** Runs reads of one list after each other, so a refresh and a new page never overwrite one another. */
export function createTurns() {
  let last: Promise<unknown> = Promise.resolve();
  return {
    take<T>(work: () => Promise<T>): Promise<T> {
      const turn = last.then(work);
      last = turn.catch(() => {});
      return turn;
    },
    /** Lets the next read start without waiting for the ones before it. */
    reset() {
      last = Promise.resolve();
    },
  };
}

export interface Task {
  loading: () => boolean;
  error: () => ListError | null;
  run: () => Promise<void>;
}

/** Work with a loading state and an error to retry from. Both belong to `key` and go away when it changes. */
export function createTask(key: () => string, work: () => Promise<void>): Task {
  const [state, setState] = createSignal<{ key: string; error: ListError | null }>();
  const current = () => (state()?.key === key() ? state() : undefined);
  const loading = () => current()?.error === null;
  return {
    loading,
    error: () => current()?.error ?? null,
    async run() {
      if (loading()) return;
      const mine = { key: key(), error: null };
      setState(mine);
      try {
        await work();
        if (state() === mine) setState(undefined);
      } catch (reason) {
        if (state() === mine) setState({ key: mine.key, error: asError(reason) });
      }
    },
  };
}

export type Search<T> = Task & { found: () => Found<T> | null };

/** A search on GitHub whose results show only while `key`, which holds what was searched for, stays the same. */
export function createSearch<T>(key: () => string, find: () => Promise<Found<T>>): Search<T> {
  const [result, setResult] = createSignal<{ key: string; found: Found<T> }>();
  const task = createTask(key, async () => {
    const asked = key();
    const found = await find();
    if (asked === key()) setResult({ key: asked, found });
  });
  return { ...task, found: () => (result()?.key === key() ? result()!.found : null) };
}

export interface End {
  kind: "loading" | "failed" | "paused" | "more" | "done";
  text: string;
  action?: string;
}

const clock = (time: number) => new Date(time).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

function endOfTask(task: Pick<Task, "loading" | "error">, busy: string, failed: string, now: number): End | null {
  if (task.loading()) return { kind: "loading", text: busy };
  const error = task.error();
  if (!error) return null;
  if (error.kind !== "rateLimited") return { kind: "failed", text: failed, action: "Try again" };
  return error.until > now ? { kind: "paused", text: `GitHub needs a pause. More at ${clock(error.until)}` } : null;
}

export interface ListEnd {
  /** What the list holds, such as "open issues". */
  what: string;
  loaded: number;
  total: number;
  next: string | null;
  filtered: boolean;
  more: Pick<Task, "loading" | "error">;
  search: Pick<Search<unknown>, "loading" | "error" | "found">;
}

/** The last line of a list, or null when the list is short enough not to need one. */
export function endOfList(list: ListEnd, now: number): End | null {
  const { loaded, total, next } = list;
  if (!next && total <= PAGE) return null;
  if (list.filtered) {
    const found = list.search.found();
    if (found && found.total > found.rows.length)
      return { kind: "done", text: `GitHub found ${found.total}, showing ${found.rows.length}` };
    if (found || !next) return { kind: "done", text: `All ${total} searched` };
    return (
      endOfTask(list.search, "Searching GitHub", "Couldn't search GitHub", now) ?? {
        kind: "more",
        text: `Searched ${loaded} of ${total}`,
        action: "Search all on GitHub",
      }
    );
  }
  if (!next) return { kind: "done", text: `All ${total} ${list.what}` };
  const coming = Math.min(PAGE, Math.max(1, total - loaded));
  return (
    endOfTask(list.more, `Loading ${coming} more`, "Couldn't load more", now) ?? {
      kind: "more",
      text: `${loaded} of ${total}`,
      action: `Show ${coming} more`,
    }
  );
}

/** The last line of the merged group. Its total isn't known: GitHub counts every pull request ever merged. */
export const endOfMerged = (loaded: number, more: Pick<Task, "loading" | "error">, now: number): End =>
  endOfTask(more, `Loading ${PAGE} more`, "Couldn't load more", now) ?? {
    kind: "more",
    text: `Newest ${loaded} merged`,
    action: `Show ${PAGE} more`,
  };
