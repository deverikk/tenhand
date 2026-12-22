import { describe, expect, it } from "vitest";
import { canMerge, checkRows, mergedText, resolvePrompt, type MergeCheck, type Merged } from "./merge";

const clean: MergeCheck = {
  branch: "feat/search",
  target: "main",
  mainPath: "C:\\app",
  commits: 2,
  uncommitted: 0,
  mainUncommitted: 0,
  conflicts: [],
};

describe("merge", () => {
  it("passes all three checks when the branch is ready", () => {
    expect(checkRows(clean).map((row) => [row.ok, row.label, row.detail])).toEqual([
      [true, "All changes committed", "2 commits"],
      [true, "Main has no uncommitted changes", undefined],
      [true, "Merges without conflicts", "checked just now"],
    ]);
    expect(canMerge(clean)).toBe(true);
  });

  it("says in words what stops the merge", () => {
    const rows = checkRows({ ...clean, commits: 0, uncommitted: 1, mainUncommitted: 3, conflicts: ["a.ts", "b.ts"] });
    expect(rows.map((row) => [row.ok, row.label])).toEqual([
      [false, "1 file isn't committed"],
      [false, "main has 3 files not committed"],
      [false, "2 files conflict with main"],
    ]);
    expect(checkRows({ ...clean, commits: 0 })[0].label).toBe("No commits to merge into main");
    expect(canMerge({ ...clean, commits: 0 })).toBe(false);
  });

  it("merges past files that stay behind and says how many", () => {
    const check = { ...clean, uncommitted: 2 };
    expect(checkRows(check)[0]).toMatchObject({ ok: true, note: true, label: "2 files stay behind" });
    expect(canMerge(check)).toBe(true);
    expect(checkRows({ ...clean, uncommitted: 1 })[0].label).toBe("1 file stays behind");
  });

  it("describes the merge and asks Claude to resolve conflicts", () => {
    const merged: Merged = {
      branch: "feat/search",
      target: "main",
      mainPath: "C:\\app",
      folder: "C:\\app-wt\\search",
      folderRemoved: true,
      leftBehind: 0,
      before: "a",
      after: "b",
    };
    expect(mergedText(merged)).toBe("Merged into main. Folder removed, branch kept.");
    expect(mergedText({ ...merged, folderRemoved: false })).toMatch(/folder stays/);
    expect(mergedText({ ...merged, folderRemoved: false, leftBehind: 2 })).toBe(
      "Merged into main. 2 files stay behind, so the worktree is kept.",
    );
    expect(resolvePrompt({ ...clean, conflicts: ["a.ts"] })).toMatch(
      /^Merge main into this branch \(feat\/search\) and resolve the conflicts in:\n- a\.ts\n/,
    );
  });
});
