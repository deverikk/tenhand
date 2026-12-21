import { describe, expect, it, vi } from "vitest";

vi.mock("../session", () => ({
  branchFromMessage: (title: string) => `fix/${title.toLowerCase().split(" ").slice(0, 2).join("-")}`,
}));

const { branchForIssue, taskFromIssue, withFixes } = await import("./issue");

describe("starting an agent on an issue", () => {
  const issue = {
    number: 57,
    title: "Terminal colors lost",
    body: "Old output turns white.",
    discussion: [
      { author: "mira", body: "Same on my machine." },
      { author: null, body: "  " },
    ],
  };

  it("makes the task from the issue and its comments", () => {
    expect(taskFromIssue(issue)).toBe(
      "Terminal colors lost (#57)\n\nOld output turns white.\n\nComment from mira:\nSame on my machine.",
    );
    expect(taskFromIssue({ ...issue, body: "x".repeat(5000), discussion: [] }).length).toBeLessThan(4100);
  });

  it("names the branch after the issue", () => {
    expect(branchForIssue(issue)).toBe("fix/57-terminal-colors");
  });

  it("links the pull request to the issue once", () => {
    expect(withFixes("## What\nX", 57)).toBe("## What\nX\n\nFixes #57");
    expect(withFixes("Closes #57", 57)).toBe("Closes #57");
    expect(withFixes("", 57)).toBe("Fixes #57");
    expect(withFixes("## What", null)).toBe("## What");
  });
});
