import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { cleanDescription, pullPrompt } from "./pull.ts";

describe("pullPrompt", () => {
  const input = {
    title: "Tray icon",
    task: "Show agent status",
    log: "feat: tray",
    diff: "+icon",
    examples: ["## What\nX"],
  };

  it("follows the repository's merged pull requests when it has some", () => {
    const prompt = pullPrompt(input);
    assert.ok(prompt.includes('titled "Tray icon"'));
    assert.ok(prompt.includes("--- Example 1 ---\n## What\nX"));
    assert.ok(prompt.includes("Show agent status"));
  });

  it("asks for a short description when there's nothing to follow", () => {
    assert.ok(pullPrompt({ ...input, examples: [], task: "" }).includes("no merged pull requests"));
  });
});

describe("cleanDescription", () => {
  it("keeps only the description", () => {
    assert.equal(cleanDescription("```markdown\n## What\nX\n```"), "## What\nX");
    assert.equal(cleanDescription("Description: ## What\nX\nCo-authored-by: someone"), "## What\nX");
  });
});
