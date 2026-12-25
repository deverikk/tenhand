import { beforeAll, describe, expect, it, vi } from "vitest";
import { newTurn, type Turn, type TurnItem } from "./messages";
import type { SessionRun } from "./runs";

vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
let since: typeof import("./sinceLeft");
beforeAll(async () => void (since = await import("./sinceLeft")));

const MIN = 60_000;
const said = (text: string): TurnItem => ({ kind: "text", text });
const edit = (file: string): TurnItem => ({
  kind: "tool",
  id: file,
  name: "Edit",
  summary: "",
  status: "done",
  input: { file_path: file },
});
const turn = (id: string, items: TurnItem[], changes: Partial<Turn> = {}): Turn => ({
  ...newTurn("x"),
  id,
  items,
  status: "done",
  ...changes,
});
const run = (turns: Turn[], changes: Partial<SessionRun> = {}) =>
  ({ turns, permissions: [], spent: 0, wait: null, failure: null, ...changes }) as SessionRun;

describe("since you left", () => {
  it("starts at the first thing you haven't seen", () => {
    const items = [said("one"), edit("a.ts"), said("two")];
    const left = since.leftAt([turn("t", items.slice(0, 2))], 0, 0);
    expect(since.newFrom([turn("t", items)], left)).toEqual({ turnId: "t", item: items[2] });
    expect(since.newFrom([turn("t", items.slice(0, 2)), turn("u", [])], left)).toEqual({ turnId: "u", item: null });
    expect(since.newFrom([turn("t", items.slice(0, 2))], left)).toBeNull();
    expect(since.newFrom([], left)).toBeNull();
  });

  it("only counts what a saved chat keeps", () => {
    const thought: TurnItem = { kind: "thinking", id: "h", text: "hm", live: false } as TurnItem;
    const left = since.leftAt([turn("t", [thought, said("one")])], 0, 0);
    const now = [said("one"), said("two")];
    expect(since.newFrom([turn("t", now)], left)?.item).toBe(now[1]);
  });

  it("only counts as away after five minutes", () => {
    const left = since.leftAt([], 0, 0);
    expect(since.wasAway(left, 4 * MIN)).toBe(false);
    expect(since.wasAway(left, 5 * MIN)).toBe(true);
    expect(since.wasAway(undefined, 5 * MIN)).toBe(false);
  });

  it("says how it ended, from there on", () => {
    const items = [edit("old.ts"), edit("a.ts"), edit("a.ts"), edit("b.ts")];
    const done = turn("t", items, { sentAt: 0, repliedAt: 30 * MIN });
    const from = { turnId: "t", item: items[1] };
    const left = { at: MIN, turns: 1, items: 1, spent: 1 };
    expect(since.recapOf(run([done], { spent: 1.42 }), from, left, 42 * MIN)).toEqual({
      look: "done",
      title: "Claude finished 12 min ago",
      body: "2 files changed, $0.42. It took 30 min.",
      review: true,
    });
    const failed = { ...done, status: "failed" as const, detail: "Can't reach Claude." };
    expect(since.recapOf(run([failed]), from, left, 42 * MIN)).toMatchObject({
      look: "stopped",
      title: "Stopped 12 min ago",
      body: "Can't reach Claude. 2 files changed before that.",
    });
    const running = { ...done, status: "running" as const };
    expect(since.recapOf(run([running]), from, left, 42 * MIN).title).toBe("Still working, 3 steps so far");
  });
});
