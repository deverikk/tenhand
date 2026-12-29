import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import type { PreToolUseHookInput } from "@anthropic-ai/claude-agent-sdk";
import { readOnlyOptions, whyRefused } from "./readOnly.ts";

const root = mkdtempSync(join(tmpdir(), "tenhand-readonly-"));
const project = join(root, "project");
mkdirSync(join(project, "src"), { recursive: true });
mkdirSync(join(root, "project-other"));
writeFileSync(join(project, "src", "a.ts"), "a");
writeFileSync(join(root, "secret.txt"), "s");
symlinkSync(root, join(project, "way-out"), "junction");
after(() => rmSync(root, { recursive: true, force: true }));

const refused = async (tool: string, input: unknown) =>
  (await whyRefused(project, ["mcp__review__comment"], tool, input)) !== null;

describe("whyRefused", () => {
  it("lets files in the folder be read and searched", async () => {
    assert.equal(await refused("Read", { file_path: join(project, "src", "a.ts") }), false);
    assert.equal(await refused("Read", { file_path: "src/a.ts" }), false);
    assert.equal(await refused("Read", { file_path: "src/..a.ts" }), false);
    assert.equal(await refused("Grep", { pattern: "../x", path: project, glob: "*.{ts,tsx}" }), false);
    assert.equal(await refused("Grep", { pattern: "x" }), false);
    assert.equal(await refused("Glob", { pattern: "src/**/*.ts" }), false);
    assert.equal(await refused("mcp__review__comment", {}), false);
  });

  it("refuses everything else outside it", async () => {
    for (const file_path of [
      join(root, "secret.txt"),
      "../secret.txt",
      join(root, "project-other", "a.ts"),
      "~/.ssh/id_rsa",
      ...(process.platform === "win32" ? ["\\\\server\\share\\a.txt"] : []),
      "//server/share/a.txt",
      join(project, "way-out", "secret.txt"),
    ]) {
      assert.equal(await refused("Read", { file_path }), true, file_path);
    }
    assert.equal(await refused("Grep", { pattern: "x", path: root }), true);
    for (const pattern of ["../**", "C:/Users/**", "/etc/*", "~/*", "src/../../*", "{a,../b}/*", "{C:/a,b}"]) {
      assert.equal(await refused("Glob", { pattern }), true, pattern);
    }
  });

  it("refuses every tool that changes, runs, starts or fetches something", async () => {
    for (const tool of ["Edit", "Write", "NotebookEdit", "Bash", "PowerShell", "WebFetch", "WebSearch", "Agent"]) {
      assert.equal(await refused(tool, { file_path: join(project, "src", "a.ts") }), true, tool);
    }
    assert.equal(await refused("mcp__github__create_issue", {}), true);
    assert.equal(await refused("mcp__review__other", {}), true);
  });
});

describe("readOnlyOptions", () => {
  const options = readOnlyOptions(project, ["mcp__review__comment"]);
  const decide = async (tool_name: string, tool_input: unknown) => {
    const hook = options.hooks!.PreToolUse![0].hooks[0];
    const input = { hook_event_name: "PreToolUse", tool_name, tool_input } as PreToolUseHookInput;
    const result = await hook(input, "t1", { signal: new AbortController().signal });
    const specific = "hookSpecificOutput" in result ? result.hookSpecificOutput : undefined;
    return specific?.hookEventName === "PreToolUse" ? specific.permissionDecision : undefined;
  };

  it("offers only tools that read", () => {
    assert.deepEqual(options.tools, ["Read", "Grep", "Glob"]);
    assert.equal(options.strictMcpConfig, true);
    assert.deepEqual(options.settingSources, ["user"]);
  });

  it("decides on every call by itself", async () => {
    assert.equal(await decide("Read", { file_path: "src/a.ts" }), "allow");
    assert.equal(await decide("Read", { file_path: join(root, "secret.txt") }), "deny");
    assert.equal(await decide("Bash", { command: "ls" }), "deny");
  });
});
