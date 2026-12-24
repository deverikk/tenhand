import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { fixingEnv, reachesGithub } from "./fixing.ts";

describe("reachesGithub", () => {
  it("stops pushes, gh and GitHub's own tools", () => {
    for (const command of ["git push", "git -C ../x push --force", "npm test && git push origin x", "gh pr merge 3"]) {
      assert.equal(reachesGithub("Bash", { command }), true, command);
    }
    assert.equal(reachesGithub("PowerShell", { command: "git.exe push" }), true);
    assert.equal(reachesGithub("mcp__github__merge_pull_request", {}), true);
  });

  it("leaves ordinary work alone", () => {
    for (const command of [
      "git commit -m fix",
      "git stash push",
      "git commit -m 'push it'",
      "npm test",
      "git fetch origin main",
      "cat high.txt",
    ]) {
      assert.equal(reachesGithub("Bash", { command }), false, command);
    }
    assert.equal(reachesGithub("Edit", { file_path: "push.ts" }), false);
    assert.equal(reachesGithub("mcp__tenhand__preview", {}), false);
  });
});

describe("fixingEnv", () => {
  it("sends pushes nowhere and keeps fetching as it was", () => {
    const dir = mkdtempSync(join(tmpdir(), "tenhand-fixing-"));
    const git = (...args: string[]) =>
      execFileSync("git", args, { cwd: dir, env: { ...process.env, ...fixingEnv(process.env) }, encoding: "utf8" });
    try {
      git("init", "-q");
      for (const [name, url] of [
        ["a", "https://github.com/o/r.git"],
        ["b", "git@github.com:o/r.git"],
      ]) {
        git("remote", "add", name, url);
        assert.equal(git("remote", "get-url", name).trim(), url);
        assert.match(git("remote", "get-url", "--push", name), /^tenhand-publishes-this:/);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("adds to git settings that are already in the environment", () => {
    const env = fixingEnv({ GIT_CONFIG_COUNT: "2" });
    assert.equal(env.GIT_CONFIG_COUNT, "6");
    assert.match(env.GIT_CONFIG_KEY_2, /pushInsteadOf/);
    assert.equal(env.GIT_CONFIG_KEY_0, undefined);
  });
});
