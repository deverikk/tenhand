import { beforeEach, expect, it, vi } from "vitest";
import type { Pick } from "./suggestions";

const kept = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (key: string) => kept.get(key) ?? null,
  setItem: (key: string, value: string) => void kept.set(key, value),
});
const calls: [string, Record<string, unknown>][] = [];
let answers: Record<string, unknown> = {};
vi.mock("@tauri-apps/api/core", () => ({
  invoke: async (name: string, args: Record<string, unknown>) => {
    calls.push([name, args]);
    const answer = answers[name];
    if (answer instanceof Error) throw answer.message;
    return answer ?? null;
  },
}));
let worktrees: object[] = [];
vi.mock("../../core", () => ({ executeCommand: async () => worktrees }));

const { createSuggestions } = await import("./suggestionStore");

const pick = (key: string, line: number): Pick => ({
  key,
  thread: `t-${key}`,
  file: "a.ts",
  line,
  endLine: line,
  was: null,
  lines: ["x"],
  by: "mira",
  credit: null,
});
const pushed = vi.fn(async () => {});
const store = () =>
  createSuggestions(() => ({ repo: "o/r", number: 4, project: "C:\\r", head: "feat/x", headSha: "abc" }), { pushed });
const names = () => calls.map(([name]) => name);

beforeEach(() => {
  kept.clear();
  calls.length = 0;
  pushed.mockClear();
  worktrees = [{ path: "C:\\wt", branch: "feat/x", missing: false }];
  answers = { apply_suggestions: { state: "done", sha: "s1", unpushed: 1 } };
});

it("commits a batch, then pushes it and settles its threads", async () => {
  const suggestions = store();
  suggestions.add(pick("a", 1));
  suggestions.add(pick("b", 5));
  await suggestions.apply(suggestions.picks());
  expect(suggestions.picks()).toEqual([]);
  expect(suggestions.isApplied(pick("b", 5))).toBe(true);
  expect(store().here()?.commits).toEqual([{ sha: "s1", keys: ["a", "b"], threads: ["t-a", "t-b"] }]);
  await suggestions.push();
  expect(calls.at(-1)).toEqual(["push_suggestions", { path: "C:\\wt", branch: "feat/x", sha: "s1" }]);
  expect(pushed).toHaveBeenCalledWith(["t-a", "t-b"]);
  expect(suggestions.here()).toBeNull();
});

it("undoes one commit at a time", async () => {
  const suggestions = store();
  await suggestions.apply([pick("a", 1)]);
  answers.apply_suggestions = { state: "done", sha: "s2", unpushed: 2 };
  await suggestions.apply([pick("b", 5)]);
  await suggestions.undo();
  expect(calls.at(-1)).toEqual(["undo_suggestions", { path: "C:\\wt", sha: "s2" }]);
  expect(suggestions.here()).toMatchObject({ unpushed: 1, commits: [{ sha: "s1" }] });
});

it("marks what doesn't fit and keeps the rest picked", async () => {
  answers.apply_suggestions = { state: "moved", keys: ["a"] };
  const suggestions = store();
  suggestions.add(pick("a", 1));
  suggestions.add(pick("b", 5));
  await suggestions.apply(suggestions.picks());
  expect(suggestions.isMoved(pick("a", 1))).toBe(true);
  expect(suggestions.picks().map((one) => one.key)).toEqual(["b"]);
  expect(suggestions.trouble()?.title).toBe("Couldn't apply them");
  expect(suggestions.here()).toBeNull();
});

it("checks the branch out when no worktree has it", async () => {
  worktrees = [];
  answers.checkout_worktree = { path: "C:\\new", branch: "feat/x" };
  await store().apply([pick("a", 1)]);
  expect(names()).toEqual(["checkout_worktree", "apply_suggestions"]);
  expect(calls[1][1].path).toBe("C:\\new");
});

it("keeps the commit here when the push is refused", async () => {
  const suggestions = store();
  await suggestions.apply([pick("a", 1)]);
  answers.push_suggestions = new Error("no");
  await suggestions.push();
  expect(suggestions.trouble()?.title).toBe("Couldn't push it");
  expect(suggestions.here()?.commits).toHaveLength(1);
});
