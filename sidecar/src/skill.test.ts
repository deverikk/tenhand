import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { cleanSkill, skillPrompt } from "./skill.ts";

const SKILL = "---\nname: release-notes\ndescription: Use when writing release notes.\n---\n\n1. List what merged.";

describe("skillPrompt", () => {
  it("says what the skill is for", () => {
    assert.match(skillPrompt("Writing release notes"), /help with:\nWriting release notes\n/);
  });
});

describe("cleanSkill", () => {
  it("keeps a plain file as it is", () => {
    assert.equal(cleanSkill(SKILL), `${SKILL}\n`);
  });

  it("takes a fence and the line above it away", () => {
    assert.equal(cleanSkill(`\`\`\`markdown\n${SKILL}\n\`\`\``), `${SKILL}\n`);
    assert.equal(cleanSkill(`Here it is:\n\n\`\`\`md\n${SKILL}\n\`\`\``), `${SKILL}\n`);
  });

  it("keeps code inside the skill", () => {
    const text = `${SKILL}\n\n\`\`\`sh\ngit log\n\`\`\``;
    assert.equal(cleanSkill(text), `${text}\n`);
  });

  it("refuses a reply that isn't a skill", () => {
    assert.throws(() => cleanSkill("What should it do?"), /couldn't be used/);
  });
});
