import { describe, expect, it } from "vitest";
import { commitRestText, commitTitle, committedText, joinMessage, splitMessage, unviewedNote } from "./commit";

describe("commit", () => {
  it("splits a drafted message into a subject and details", () => {
    expect(splitMessage("feat(search): add titles\r\n\r\nCapped at 20.\nHides archived.")).toEqual({
      subject: "feat(search): add titles",
      details: "Capped at 20.\nHides archived.",
    });
    expect(splitMessage("fix: typo")).toEqual({ subject: "fix: typo", details: "" });
  });

  it("joins them back with a blank line, leaving out empty details", () => {
    expect(joinMessage(" feat: x ", "Why.")).toBe("feat: x\n\nWhy.");
    expect(joinMessage("feat: x", "  ")).toBe("feat: x");
  });

  it("names how many files and how many weren't viewed", () => {
    expect(commitTitle(0)).toBe("Commit changes");
    expect(committedText({ count: 4 })).toBe("Committed 4 files");
    expect(committedText({ count: 1, before: "a" })).toBe("Added 1 file to the last commit");
    expect(committedText({ count: 0, before: "a" })).toBe("Changed the last commit's message");
    expect(commitRestText(2)).toBe("Commit the other 2…");
    expect(commitRestText(1)).toBe("Commit the other one…");
    expect(commitTitle(1)).toBe("Commit 1 file");
    expect(commitTitle(7)).toBe("Commit 7 files");
    expect(unviewedNote(0)).toBeNull();
    expect(unviewedNote(1)).toBe("1 file you haven't viewed is included.");
    expect(unviewedNote(3)).toBe("3 files you haven't viewed are included.");
  });
});
