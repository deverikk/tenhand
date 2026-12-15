import { describe, expect, it } from "vitest";
import {
  branchFromMessage,
  canCleanUp,
  cleanUpWarning,
  comparedText,
  continuationPrompt,
  formatSize,
  removeWarning,
  shortPath,
  worktreePath,
  worktreeTip,
  type ListedWorktree,
} from "./worktrees";

describe("branchFromMessage", () => {
  it("names a feature from the first line", () => {
    expect(branchFromMessage("Search sessions by title\nand keep it fast")).toBe("feat/search-sessions-by-title");
    expect(branchFromMessage("Can you approve from the toast?")).toBe("feat/approve-from-toast");
  });

  it("picks fix/ and chore/ from the wording", () => {
    expect(branchFromMessage("Fix sidecar restart loop")).toBe("fix/sidecar-restart-loop");
    expect(branchFromMessage("The sidecar crashes on start")).toBe("fix/sidecar-crashes-on-start");
    expect(branchFromMessage("Bump the Tauri dependencies")).toBe("chore/bump-tauri-dependencies");
  });

  it("keeps it short and plain", () => {
    expect(branchFromMessage("Add a résumé page with one two three four five")).toBe(
      "feat/add-resume-page-with-one-two",
    );
    expect(branchFromMessage("  🙂  ")).toBe("");
  });
});

describe("worktree folders", () => {
  it("go next to the project, named after the branch", () => {
    expect(worktreePath("C:\\Users\\me\\Documents\\tenhand", "feat/search-by-title")).toBe(
      "C:\\Users\\me\\Documents\\tenhand-wt\\search-by-title",
    );
    expect(shortPath("C:\\Users\\me\\Documents\\tenhand-wt\\search-by-title")).toBe(
      "…\\Documents\\tenhand-wt\\search-by-title",
    );
  });
});

describe("worktreeTip", () => {
  const path = "C:\\Users\\me\\Documents\\tenhand-wt\\search";

  it("names the branch, folder and how far it is from where it started", () => {
    expect(worktreeTip({ branch: "feat/search", base: "main", ahead: 2, behind: 0 }, path, "main")).toBe(
      "feat/search\n…\\Documents\\tenhand-wt\\search · From main · 2 commits ahead",
    );
    expect(worktreeTip({ branch: "feat/search", base: "main", ahead: 0, behind: 3 }, path, "main")).toBe(
      "feat/search\n…\\Documents\\tenhand-wt\\search · From main · no commits yet, 3 behind",
    );
  });

  it("says what it compares against once the worktree moved to another branch", () => {
    expect(worktreeTip({ branch: "fix/next", base: "origin/main", ahead: 1, behind: 0 }, path, "feat/search")).toBe(
      "fix/next\n…\\Documents\\tenhand-wt\\search · Compared to origin/main · 1 commit ahead",
    );
  });

  it("leaves out the comparison when it isn't known", () => {
    expect(worktreeTip(null, path, "main")).toBe("search\n…\\Documents\\tenhand-wt\\search");
  });
});

describe("continuationPrompt", () => {
  const from = { title: "Search sessions by title", branch: "feat/search" };

  it("keeps your message first so the title and branch come from it", () => {
    expect(continuationPrompt("Add highlighting", from, true)).toBe(
      "Add highlighting\n\n(This continues the session “Search sessions by title”. This worktree starts from its branch feat/search, so that work is already here.)",
    );
  });

  it("only names the branch when the new session doesn't start from it", () => {
    expect(continuationPrompt("Add highlighting", from, false)).toContain("That work is on the branch feat/search.");
  });
});

const tree = (over: Partial<ListedWorktree> = {}): ListedWorktree => ({
  path: "C:\\Users\\me\\Documents\\tenhand-wt\\search",
  branch: "feat/search",
  main: false,
  missing: false,
  locked: false,
  changed: 0,
  added: 0,
  removed: 0,
  ahead: 0,
  behind: 0,
  ...over,
});

describe("worktree list", () => {
  it("says how a worktree compares with main in plain words", () => {
    expect(comparedText(tree({ ahead: 1, behind: 4 }))).toBe("1 ahead, 4 behind");
    expect(comparedText(tree({ behind: 12 }))).toBe("12 behind");
    expect(comparedText(tree())).toBe("Up to date");
    expect(comparedText(tree({ main: true }))).toBe("—");
    expect(comparedText(tree({ missing: true }))).toBe("Folder missing");
  });

  it("only offers to clean up worktrees that hold nothing main lacks", () => {
    expect(canCleanUp(tree({ behind: 3 }), false)).toBe(true);
    expect(canCleanUp(tree({ missing: true, ahead: 2 }), false)).toBe(true);
    expect(canCleanUp(tree({ ahead: 1 }), false)).toBe(false);
    expect(canCleanUp(tree({ changed: 2 }), false)).toBe(false);
    expect(canCleanUp(tree(), true)).toBe(false);
    expect(canCleanUp(tree({ main: true }), false)).toBe(false);
    expect(canCleanUp(tree({ locked: true }), false)).toBe(false);
    expect(canCleanUp(tree({ locked: true, missing: true }), false)).toBe(false);
  });

  it("formats folder sizes", () => {
    expect(formatSize(412 * 1024 * 1024)).toBe("412 MB");
    expect(formatSize(1.9 * 1024 ** 3)).toBe("1.9 GB");
    expect(formatSize(900)).toBe("900 bytes");
  });

  it("warns what removing loses and what stays", () => {
    expect(removeWarning(tree({ changed: 3 }))).toBe(
      "Deletes the folder …\\Documents\\tenhand-wt\\search. The branch feat/search and its session stay. Its 3 uncommitted changes are lost, and that can't be undone.",
    );
    expect(removeWarning(tree())).not.toContain("lost");
    expect(cleanUpWarning([tree(), tree({ branch: "fix/a" }), tree({ branch: null })], "main")).toBe(
      "Deletes the folders of feat/search, fix/a and Detached (search). Nothing in them is missing from main. Their branches and sessions stay.",
    );
  });
});
