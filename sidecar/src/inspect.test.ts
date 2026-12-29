import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import {
  eachLimited,
  inAgentScratch,
  inspectSessions,
  launchedFrom,
  openedPulls,
  startedBySession,
  transcriptCwd,
  windowsPath,
} from "./inspect.ts";

const derived = (via: string) =>
  JSON.stringify({
    type: "derived-from",
    v: 1,
    sessionId: "s",
    sessions: [{ type: "claude_code_session", id: "p", via }],
  });
const owner = JSON.stringify({ type: "session-owner", sessionId: "s" });
const user = (cwd: string) => JSON.stringify({ type: "user", cwd });

describe("startedBySession", () => {
  it("is true when another session started the run", () => {
    assert.equal(startedBySession(`${owner}\n${derived("subprocess")}\n`), true);
  });

  it("is false for other origins and plain transcripts", () => {
    assert.equal(startedBySession(`${owner}\n${derived("launch")}\n`), false);
    assert.equal(startedBySession(`${owner}\n{"type":"user"}\n`), false);
  });

  it("ignores a line cut off at the end of the head", () => {
    assert.equal(startedBySession(`${owner}\n${derived("subprocess").slice(0, 40)}`), false);
  });
});

describe("launchedFrom", () => {
  it("names the session that launched this one", () => {
    assert.equal(launchedFrom(`${owner}\n${derived("launch")}\n`), "p");
  });

  it("is undefined for tool-call runs and plain transcripts", () => {
    assert.equal(launchedFrom(`${derived("subprocess")}\n`), undefined);
    assert.equal(launchedFrom(`${owner}\n`), undefined);
  });
});

describe("windowsPath", () => {
  it("turns a Git Bash path into a Windows one", () => {
    assert.equal(windowsPath("/c/Users/me/Tenhand", "win32"), "C:\\Users\\me\\Tenhand");
    assert.equal(windowsPath("/d", "win32"), "D:\\");
  });

  it("leaves Windows paths and other systems alone", () => {
    assert.equal(windowsPath("C:\\work", "win32"), "C:\\work");
    assert.equal(windowsPath("/c/work", "linux"), "/c/work");
    assert.equal(windowsPath("/home/me", "win32"), "/home/me");
  });
});

describe("transcriptCwd", () => {
  let dir: string;
  const transcript = async (name: string, text: string) => {
    const path = join(dir, name);
    await writeFile(path, text);
    return path;
  };

  before(async () => {
    dir = await mkdtemp(join(tmpdir(), "tenhand-cwd-"));
  });

  after(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("takes the first folder the transcript records, however far in", async () => {
    const pasted = JSON.stringify({ type: "user", message: "x".repeat(200_000) });
    const path = await transcript("far.jsonl", `${owner}\n${pasted}\n${user("/c/work")}\n${user("C:\\other")}\n`);
    assert.equal(await transcriptCwd(path), windowsPath("/c/work"));
  });

  it("is undefined when none is recorded or the file is missing", async () => {
    assert.equal(await transcriptCwd(await transcript("none.jsonl", `${owner}\n`)), undefined);
    assert.equal(await transcriptCwd(join(dir, "missing.jsonl")), undefined);
  });
});

describe("inspectSessions", () => {
  let config: string;
  const previous = process.env.CLAUDE_CONFIG_DIR;

  before(async () => {
    config = await mkdtemp(join(tmpdir(), "tenhand-inspect-"));
    const project = join(config, "projects", "C--work-app");
    await mkdir(project, { recursive: true });
    await writeFile(join(project, "probe.jsonl"), `${owner}\n${derived("subprocess")}\n`);
    await writeFile(join(project, "chat.jsonl"), `${owner}\n${user("C:\\work\\app")}\n`);
    await writeFile(join(project, "child.jsonl"), `${derived("launch")}\n${user("C:\\work\\app")}\n`);
    process.env.CLAUDE_CONFIG_DIR = config;
  });

  after(async () => {
    if (previous === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = previous;
    await rm(config, { recursive: true, force: true });
  });

  it("finds runs other sessions started and folders the SDK left out", async () => {
    const inspected = await inspectSessions(["probe", "chat", "child", "missing"].map((sessionId) => ({ sessionId })));
    assert.deepEqual(inspected.get("probe"), { spawned: true, parent: undefined, cwd: undefined });
    assert.deepEqual(inspected.get("chat"), { spawned: false, parent: undefined, cwd: "C:\\work\\app" });
    assert.deepEqual(inspected.get("child"), { spawned: false, parent: "p", cwd: "C:\\work\\app" });
    assert.deepEqual(inspected.get("missing"), { spawned: false, parent: undefined, cwd: undefined });
  });

  it("finds the pull requests a session opened, each once", async () => {
    const link = (number: number, host = "github.com") =>
      JSON.stringify({ type: "pr-link", prNumber: number, prUrl: `https://${host}/me/app/pull/${number}` });
    const quoted = JSON.stringify({ type: "user", message: { content: link(9) } });
    const lines = [link(7), quoted, link(7), link(5, "git.work.example"), link(8), '{"type":"pr-link","prUrl":'];
    await writeFile(join(config, "projects", "C--work-app", "opened.jsonl"), lines.join("\n"));
    assert.deepEqual(await openedPulls(["opened", "chat", "missing"]), [
      { sessionId: "opened", repo: "me/app", number: 7 },
      { sessionId: "opened", repo: "me/app", number: 8 },
    ]);
  });

  it("counts a run in an agent's scratch folder", async () => {
    const cwd = join(tmpdir(), "claude", "s", "1", "scratchpad", "probe");
    assert.equal((await inspectSessions([{ sessionId: "chat", cwd }])).get("chat")?.spawned, true);
  });
});

describe("inAgentScratch", () => {
  const temp = "C:\\Users\\me\\AppData\\Local\\Temp";

  it("matches folders under the temp claude folder, in any case or slash", () => {
    assert.equal(inAgentScratch("c:/users/me/appdata/local/temp/Claude/s/1/scratchpad/x", temp), true);
  });

  it("leaves other folders alone", () => {
    assert.equal(inAgentScratch("C:\\Users\\me\\AppData\\Local\\Temp\\claude-notes", temp), false);
    assert.equal(inAgentScratch("C:\\Users\\me\\Documents\\claude", temp), false);
    assert.equal(inAgentScratch(undefined, temp), false);
  });
});

describe("eachLimited", () => {
  it("works through every item with no more than the limit at once", async () => {
    let open = 0;
    let most = 0;
    const done: number[] = [];
    await eachLimited([1, 2, 3, 4, 5, 6, 7], 3, async (item) => {
      open += 1;
      most = Math.max(most, open);
      await new Promise((resolve) => setTimeout(resolve, item % 3));
      done.push(item);
      open -= 1;
    });
    assert.equal(most, 3);
    assert.deepEqual(
      done.toSorted((a, b) => a - b),
      [1, 2, 3, 4, 5, 6, 7],
    );
  });

  it("does nothing for an empty list", async () => {
    await eachLimited([], 3, async () => assert.fail("no work expected"));
  });
});
