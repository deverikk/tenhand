import { describe, expect, it } from "vitest";
import { broughtText, nextStep, standing, troubleOf, updateLabel, type SyncState } from "./sync";

const state = (over: Partial<SyncState>): SyncState => ({
  branch: "feat/x",
  remote: "GitHub",
  pushed: true,
  toPush: 0,
  toPull: 0,
  main: "main",
  behindMain: 0,
  merged: false,
  ...over,
});

describe("how a branch stands", () => {
  it.each([
    [{}, "Up to date with GitHub", null],
    [{ toPush: 1 }, "1 commit to push", "push"],
    [{ toPull: 3 }, "3 new commits on GitHub", "pull"],
    [{ toPush: 2, toPull: 3 }, "2 to push, 3 to pull", "pullPush"],
    [{ pushed: false }, "Only on this computer", "push"],
    [{ pushed: false, merged: true }, "Merged", null],
    [{ toPull: 1, merged: true }, "Merged", null],
    [{ remote: null, pushed: false }, "", null],
  ])("%o", (over, text, step) => {
    expect(standing(state(over))).toBe(text);
    expect(nextStep(state(over))).toBe(step);
  });

  it("says how far behind main it is", () => {
    expect(updateLabel(state({ behindMain: 4 }))).toBe("Update from main, 4 behind");
    expect(updateLabel(state({}))).toBe("Update from main");
  });
});

it("tells what came in", () => {
  const brought = { from: "origin/main", commits: 0, before: "a", after: "a" };
  expect(broughtText(brought).title).toBe("Nothing new in origin/main");
  expect(broughtText({ ...brought, commits: 1 }).body).toBe("1 commit brought in");
});

it("offers what solves a problem", () => {
  expect(troubleOf({ kind: "behind" }, "push", state({})).fix).toBe("pullPush");
  const clash = troubleOf({ kind: "conflicts", from: "main", files: ["a", "b", "c", "d"] }, "update", state({}));
  expect([clash.fix, clash.body]).toEqual(["ask", "a, b, c and 1 more. Nothing was changed yet"]);
  expect(troubleOf(new Error("odd"), "push", state({})).body).toBe("Error: odd");
});
