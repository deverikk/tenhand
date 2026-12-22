import { createRoot, createSignal } from "solid-js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Issue } from "./issues";
import type { Pull } from "./pulls";

type Args = { count: number; after: string; closed: boolean; merged: boolean };
const calls: [string, Partial<Args>][] = [];
let answer: (command: string, args: Args) => unknown = () => null;
vi.mock("@tauri-apps/api/core", () => ({
  invoke: async (command: string, args: Args) => {
    calls.push([command, args]);
    return answer(command, args);
  },
}));

const { addRows, createSearch, createTask, createTurns, endOfList, endOfMerged, mergeHead, readCount } =
  await import("./paging");
const { addPulls, groupPulls, mergePulls, moreMergedThisWeek } = await import("./pulls");
const { pullStore } = await import("./pullStore");
const { issueStore } = await import("./issueStore");

const NOW = Date.parse("2026-12-20T12:00:00Z");
/** Row 1 is the newest and every next one is a minute older. */
const at = (age: number) => new Date(NOW - age * 60_000).toISOString();
const row = (number: number, age = number) => ({ number, updatedAt: at(age) });
const rows = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => row(from + i));
const numbers = (list: { number: number }[]) => list.map((item) => item.number);
const range = (from: number, to: number) => numbers(rows(from, to));

const pull = (number: number, patch: Partial<Pull> = {}, age = number) =>
  ({
    ...row(number, age),
    title: `Change ${number}`,
    author: "me",
    merged: false,
    draft: false,
    mergedAt: null,
    checks: null,
    reviewRequested: [],
    changesRequestedBy: [],
    approvedBy: [],
    ...patch,
  }) as unknown as Pull;
const merged = (number: number, age: number) => pull(number, { merged: true, mergedAt: at(age) }, age);
const pullList = (pulls: Pull[], nextOpen: string | null = null, nextMerged: string | null = null) => ({
  viewer: "me",
  openIssues: 0,
  openPulls: 137,
  pulls,
  nextOpen,
  nextMerged,
});

beforeEach(() => {
  calls.length = 0;
});

describe("adding pages", () => {
  it("adds new rows below and leaves out ones already there", () => {
    expect(numbers(addRows([row(1), row(2)], [row(2), row(3)]))).toEqual([1, 2, 3]);
  });

  it("keeps older rows under a new first page, in order", () => {
    const before = { rows: rows(1, 100), next: "c100" };
    const head = { rows: [row(70, 0), ...rows(1, 49)], next: "c49" };
    const { rows: merged, next } = mergeHead(before, head);
    expect(numbers(merged)).toEqual([70, ...range(1, 69), ...range(71, 100)]);
    expect(next).toBe("c100");
  });

  it("drops a row the first page should have had", () => {
    const head = { rows: [row(1), ...rows(3, 51)], next: "c51" };
    const { rows: merged } = mergeHead({ rows: rows(1, 100), next: null }, head);
    expect(numbers(merged)).toEqual([1, ...range(3, 100)]);
  });

  it("starts over when so much changed that rows in between would be missing", () => {
    const head = { rows: [row(201, 0.1), row(202, 0.2)], next: "new" };
    expect(mergeHead({ rows: rows(1, 100), next: "old" }, head)).toEqual(head);
  });

  it("takes the first page alone when it is the whole list", () => {
    expect(numbers(mergeHead({ rows: rows(1, 60), next: null }, { rows: rows(1, 3), next: null }).rows)).toEqual([
      1, 2, 3,
    ]);
  });

  it("reads as many rows as are loaded, and never less than a page", () => {
    expect([0, 12, 50, 137].map(readCount)).toEqual([50, 50, 50, 137]);
  });
});

describe("longer pull request lists", () => {
  it("puts open pages above merged ones without moving a row that was there", () => {
    const list = pullList([pull(1), pull(2), merged(90, 5)], "a", "m");
    const grown = addPulls(list, { rows: [pull(3), pull(4)], total: 140, next: "b" }, false);
    expect(numbers(grown.pulls)).toEqual([1, 2, 3, 4, 90]);
    expect([grown.openPulls, grown.nextOpen, grown.nextMerged]).toEqual([140, "b", "m"]);
    const waiting = groupPulls(grown, "all", "", NOW).find((group) => group.id === "waiting")!;
    expect(numbers(waiting.pulls)).toEqual([1, 2, 3, 4]);

    const more = addPulls(grown, { rows: [merged(91, 6)], total: 900, next: null }, true);
    expect(numbers(more.pulls)).toEqual([1, 2, 3, 4, 90, 91]);
    expect([more.openPulls, more.nextOpen, more.nextMerged]).toEqual([140, "b", null]);
  });

  it("moves an older pull request to merged instead of listing it twice", () => {
    const before = pullList(
      range(1, 60).map((number) => pull(number)),
      "o",
    );
    const head = pullList([...range(1, 50).map((number) => pull(number)), merged(55, 0)], "h");
    const after = mergePulls(before, head);
    expect(numbers(after.pulls)).toEqual([...range(1, 54), ...range(56, 60), 55]);
    expect(after.nextOpen).toBe("o");
  });

  it("offers older merged ones only while they can be from this week", () => {
    const day = 24 * 60;
    expect(moreMergedThisWeek(pullList([merged(1, 2 * day)], null, "m"), NOW)).toBe(true);
    expect(moreMergedThisWeek(pullList([merged(1, 8 * day)], null, "m"), NOW)).toBe(false);
    expect(moreMergedThisWeek(pullList([merged(1, 2 * day)]), NOW)).toBe(false);
  });
});

describe("the last line of a list", () => {
  const idle = { loading: () => false, error: () => null };
  const list = {
    what: "open issues",
    loaded: 50,
    total: 137,
    next: "a" as string | null,
    filtered: false,
    more: idle,
    search: { ...idle, found: () => null },
  };

  it("says how much is loaded and offers only what is left", () => {
    expect(endOfList(list, NOW)).toEqual({ kind: "more", text: "50 of 137", action: "Show 50 more" });
    expect(endOfList({ ...list, loaded: 100 }, NOW)?.action).toBe("Show 37 more");
    expect(endOfList({ ...list, loaded: 137, next: null }, NOW)?.text).toBe("All 137 open issues");
    expect(endOfList({ ...list, total: 50, next: null }, NOW)).toBeNull();
  });

  it("says how much a filter searched", () => {
    const filtered = { ...list, filtered: true };
    expect(endOfList(filtered, NOW)).toMatchObject({ text: "Searched 50 of 137", action: "Search all on GitHub" });
    const found = (total: number) => ({ ...idle, found: () => ({ rows: [1], total }) });
    expect(endOfList({ ...filtered, search: found(1) }, NOW)?.text).toBe("All 137 searched");
    expect(endOfList({ ...filtered, search: found(73) }, NOW)?.text).toBe("GitHub found 73, showing 1");
  });

  it("offers a retry after a failure, but not while GitHub asks for a pause", () => {
    const failed = { ...idle, error: () => ({ kind: "offline" }) as const };
    expect(endOfList({ ...list, more: failed }, NOW)).toMatchObject({ kind: "failed", action: "Try again" });
    const limited = { ...idle, error: () => ({ kind: "rateLimited", until: NOW + 1 }) as const };
    expect(endOfList({ ...list, more: limited }, NOW)).toMatchObject({ kind: "paused" });
    expect(endOfList({ ...list, more: limited }, NOW)?.action).toBeUndefined();
    expect(endOfList({ ...list, more: limited }, NOW + 1)?.action).toBe("Show 50 more");
    expect(endOfMerged(20, limited, NOW).kind).toBe("paused");
    expect(endOfMerged(20, idle, NOW).text).toBe("Newest 20 merged");
  });
});

describe("tasks and turns", () => {
  it("runs one at a time and goes on after a failure", async () => {
    const turns = createTurns();
    const order: string[] = [];
    const slow = turns.take(async () => {
      await new Promise((done) => setTimeout(done, 5));
      order.push("slow");
      throw new Error("no");
    });
    const next = turns.take(async () => void order.push("next"));
    await expect(slow).rejects.toThrow("no");
    await next;
    expect(order).toEqual(["slow", "next"]);
  });

  it("keeps an error for its own key and clears it on a retry", async () => {
    await createRoot(async () => {
      const [key, setKey] = createSignal("a");
      let fail = true;
      const task = createTask(key, async () => {
        if (fail) throw { kind: "offline" };
      });
      await task.run();
      expect(task.error()).toEqual({ kind: "offline" });
      setKey("b");
      expect(task.error()).toBeNull();
      setKey("a");
      fail = false;
      await task.run();
      expect(task.error()).toBeNull();
      expect(task.loading()).toBe(false);
    });
  });

  it("drops search results that arrive after the filter changed", async () => {
    await createRoot(async () => {
      const [key, setKey] = createSignal("color");
      const search = createSearch<number>(key, async () => ({ rows: [1], total: 1 }));
      const late = search.run();
      setKey("colors");
      await late;
      expect(search.found()).toBeNull();
      await search.run();
      expect(search.found()?.rows).toEqual([1]);
    });
  });
});

describe("loading more from GitHub", () => {
  it("follows the cursor for pull requests and refreshes every loaded row when asked to", async () => {
    answer = (command, args) => {
      if (command === "github_repo") return "a/b";
      if (command === "github_more_pulls")
        return { rows: range(51, 100).map((number) => pull(number)), total: 137, next: "c100" };
      if (command === "github_pull_requests")
        return pullList(
          range(1, args.count).map((number) => pull(number)),
          `c${args.count}`,
        );
      return true;
    };
    await pullStore.open("C:/paged");
    await pullStore.moreOpen.run();
    expect(calls.at(-1)).toEqual(["github_more_pulls", { repo: "a/b", merged: false, after: "c50" }]);
    expect(numbers(pullStore.list()!.pulls)).toEqual(range(1, 100));

    await pullStore.refresh();
    expect(calls.at(-1)?.[1].count).toBe(100);
    await pullStore.poll();
    expect(calls.at(-1)?.[1].count).toBe(50);
    expect(numbers(pullStore.list()!.pulls)).toEqual(range(1, 100));
    expect(pullStore.list()!.nextOpen).toBe("c100");
  });

  it("keeps a pull request found by searching on screen after the search is cleared", async () => {
    answer = () => ({ pulls: [pull(500)], total: 1 });
    pullStore.setQuery("old");
    await pullStore.search.run();
    pullStore.select(500);
    pullStore.setQuery("");
    expect(pullStore.search.found()).toBeNull();
    expect(pullStore.selectedPull()?.number).toBe(500);
  });

  it("keeps loaded issues when a page fails, then retries from the same cursor", async () => {
    let fail = true;
    const issue = (number: number) => row(number) as Issue;
    answer = (command, args) => {
      if (command === "github_issues")
        return { viewer: "me", issues: range(1, args.count).map(issue), total: 80, next: `c${args.count}` };
      if (fail) throw { kind: "offline" };
      return { rows: range(50, 80).map(issue), total: 80, next: null };
    };
    await issueStore.refresh("a/b");
    await issueStore.more.run();
    expect(issueStore.more.error()).toEqual({ kind: "offline" });
    expect(issueStore.error()).toBeNull();
    expect(numbers(issueStore.list()!.issues)).toEqual(range(1, 50));

    fail = false;
    await issueStore.more.run();
    expect(calls.at(-1)).toEqual(["github_more_issues", { repo: "a/b", closed: false, after: "c50" }]);
    expect(numbers(issueStore.list()!.issues)).toEqual(range(1, 80));

    await issueStore.refresh("a/b", true);
    expect(calls.at(-1)?.[1].count).toBe(80);
  });

  it("does not lose a page when a refresh starts while it loads", async () => {
    const issue = (number: number) => row(number) as Issue;
    answer = async (command, args) => {
      await new Promise((done) => setTimeout(done, 2));
      if (command === "github_issues")
        return { viewer: "me", issues: range(1, args.count).map(issue), total: 200, next: `c${args.count}` };
      return { rows: range(51, 100).map(issue), total: 200, next: "c100" };
    };
    await issueStore.refresh("a/other");
    await Promise.all([issueStore.more.run(), issueStore.refresh("a/other", true)]);
    expect(numbers(issueStore.list()!.issues)).toEqual(range(1, 100));
    expect(issueStore.list()!.next).toBe("c100");
  });
});
