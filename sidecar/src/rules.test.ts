import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { PermissionUpdate } from "@anthropic-ai/claude-agent-sdk";
import { alwaysAllowRules } from "./rules.ts";

const bashRule: PermissionUpdate = {
  type: "addRules",
  rules: [{ toolName: "Bash", ruleContent: "npm test:*" }],
  behavior: "allow",
  destination: "session",
};

describe("alwaysAllowRules", () => {
  it("saves allow rules and directories to the project's local settings", () => {
    const dirs: PermissionUpdate = { type: "addDirectories", directories: ["D:\data"], destination: "session" };
    assert.deepEqual(alwaysAllowRules([bashRule, dirs]), [
      { ...bashRule, destination: "localSettings" },
      { ...dirs, destination: "localSettings" },
    ]);
  });

  it("drops anything broader than a rule, like switching the mode", () => {
    const mode: PermissionUpdate = { type: "setMode", mode: "acceptEdits", destination: "session" };
    const deny: PermissionUpdate = { ...bashRule, behavior: "deny" };
    assert.deepEqual(alwaysAllowRules([mode, deny]), []);
  });

  it("offers nothing when Claude Code says not to", () => {
    assert.deepEqual(alwaysAllowRules([bashRule], true), []);
    assert.deepEqual(alwaysAllowRules(undefined), []);
  });
});
