import { describe, expect, it } from "vitest";
import { branchFromMessage, continuationPrompt, shortPath, worktreePath, worktreeTip } from "./worktrees";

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
    expect(worktreeTip({ branch: "feat/search", ahead: 2, behind: 0 }, path, "main")).toBe(
      "feat/search\n…\\Documents\\tenhand-wt\\search · From main · 2 commits ahead",
    );
    expect(worktreeTip({ branch: "feat/search", ahead: 0, behind: 3 }, path, "main")).toBe(
      "feat/search\n…\\Documents\\tenhand-wt\\search · From main · no commits yet, 3 behind",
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
