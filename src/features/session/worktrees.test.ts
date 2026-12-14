import { describe, expect, it } from "vitest";
import { branchFromMessage, shortPath, worktreePath } from "./worktrees";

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
