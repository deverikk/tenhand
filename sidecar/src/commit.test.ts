import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { cleanMessage, draftPrompt } from "./commit.ts";

describe("draftPrompt", () => {
  it("asks for the style of the recent commits", () => {
    const prompt = draftPrompt("diff --git a/x b/x", ["feat(session): add review", "fix: typo"]);
    assert.match(prompt, /- feat\(session\): add review\n- fix: typo/);
    assert.ok(prompt.endsWith("diff --git a/x b/x"));
  });

  it("falls back to a plain subject in a new repository", () => {
    assert.match(draftPrompt("diff", []), /no commits yet/);
  });
});

describe("cleanMessage", () => {
  it("keeps a plain message as it is", () => {
    assert.equal(cleanMessage("feat: add x\n\nBecause y."), "feat: add x\n\nBecause y.");
  });

  it("drops fences, quotes and labels", () => {
    assert.equal(cleanMessage("```\nfeat: add x\n```"), "feat: add x");
    assert.equal(cleanMessage('"feat: add x"'), "feat: add x");
    assert.equal(cleanMessage("Commit message: feat: add x"), "feat: add x");
  });

  it("drops co-author and sign-off lines", () => {
    assert.equal(cleanMessage("feat: add x\n\nCo-Authored-By: Someone <a@b.c>"), "feat: add x");
  });
});
