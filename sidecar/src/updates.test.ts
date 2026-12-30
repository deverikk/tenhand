import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { updatesAllowed } from "./updates.ts";

describe("updatesAllowed", () => {
  it("updates unless the user turned it off", () => {
    assert.equal(updatesAllowed({}), true);
    assert.equal(updatesAllowed({ DISABLE_AUTOUPDATER: "0" }), true);
    assert.equal(updatesAllowed({ DISABLE_AUTOUPDATER: "1" }), false);
    assert.equal(updatesAllowed({ DISABLE_UPDATES: "true" }), false);
    assert.equal(updatesAllowed({}, { DISABLE_AUTOUPDATER: "1" }), false);
  });

  it("looks past what Claude Code sets for the programs it starts", () => {
    const env = { CLAUDECODE: "1", DISABLE_AUTOUPDATER: "1" };
    assert.equal(updatesAllowed(env), true);
    assert.equal(updatesAllowed(env, { DISABLE_AUTOUPDATER: "1" }), false);
  });

  it("leaves a Claude Code named outright as it is", () => {
    assert.equal(updatesAllowed({ TENHAND_CLAUDE_PATH: "C:\\claude.exe" }), false);
  });
});
