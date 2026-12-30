import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseCommand } from "./protocol.ts";

describe("parseCommand", () => {
  it("accepts a session start", () => {
    const line = JSON.stringify({
      type: "session.start",
      sessionId: "s1",
      cwd: "C:\\a",
      prompt: "hi",
      resume: true,
    });
    assert.deepEqual(parseCommand(line), JSON.parse(line));
  });

  it("accepts a history request and requires its folder", () => {
    const line = JSON.stringify({ type: "session.history", sessionId: "s1", cwd: "C:\\a" });
    assert.deepEqual(parseCommand(line), JSON.parse(line));
    assert.throws(() => parseCommand(JSON.stringify({ type: "session.history", sessionId: "s1" })), /cwd/);
    const part = { type: "session.history", sessionId: "s1", cwd: "C:\\a", limit: 300, before: "u9", until: "u20" };
    assert.deepEqual(parseCommand(JSON.stringify(part)), part);
    assert.throws(() => parseCommand(JSON.stringify({ ...part, limit: 0 })), /limit/);
  });

  it("accepts a rename with a title and a delete", () => {
    const rename = JSON.stringify({ type: "session.rename", sessionId: "s1", title: "Login bug" });
    assert.deepEqual(parseCommand(rename), JSON.parse(rename));
    assert.throws(() => parseCommand(JSON.stringify({ type: "session.rename", sessionId: "s1", title: "" })), /title/);
    assert.deepEqual(parseCommand('{"type":"session.delete","sessionId":"s1"}'), {
      type: "session.delete",
      sessionId: "s1",
    });
    assert.throws(() => parseCommand('{"type":"session.delete"}'), /sessionId/);
  });

  it("accepts a request for Claude Code's sessions", () => {
    assert.deepEqual(parseCommand('{"type":"sessions.list"}'), { type: "sessions.list" });
  });

  it("accepts sessions to index, each with its folder", () => {
    const line = JSON.stringify({ type: "sessions.index", sessions: [{ sessionId: "s1", cwd: "C:\\a" }] });
    assert.deepEqual(parseCommand(line), JSON.parse(line));
    assert.throws(
      () => parseCommand(JSON.stringify({ type: "sessions.index", sessions: [{ sessionId: "s1" }] })),
      /sessionId and cwd/,
    );
    assert.throws(() => parseCommand('{"type":"sessions.index"}'), /sessionId and cwd/);
  });

  it("accepts the messages waiting for Claude", () => {
    const command = { type: "session.queue", sessionId: "s1", messages: [{ id: "m1", text: "And the date" }] };
    assert.deepEqual(parseCommand(JSON.stringify(command)), command);
    const none = { ...command, messages: [] };
    assert.deepEqual(parseCommand(JSON.stringify(none)), none);
    const bad = { ...command, messages: [{ id: "m1", text: "" }] };
    assert.throws(() => parseCommand(JSON.stringify(bad)), /messages must be a list/);
    assert.throws(() => parseCommand('{"type":"session.queue","sessionId":"s1"}'), /messages must be a list/);
  });

  it("accepts stopping one task of a session", () => {
    const line = '{"type":"session.stopTask","sessionId":"s1","taskId":"a1"}';
    assert.deepEqual(parseCommand(line), { type: "session.stopTask", sessionId: "s1", taskId: "a1" });
    assert.throws(() => parseCommand('{"type":"session.stopTask","sessionId":"s1"}'), /taskId/);
  });

  it("accepts reading a task's output", () => {
    const command = { type: "task.output", sessionId: "s1", taskId: "b1", most: 4096, known: 12 };
    assert.deepEqual(parseCommand(JSON.stringify(command)), command);
    assert.throws(() => parseCommand(JSON.stringify({ ...command, most: 0 })), /most/);
  });

  it("accepts a session stop", () => {
    assert.deepEqual(parseCommand('{"type":"session.stop","sessionId":"s1"}'), {
      type: "session.stop",
      sessionId: "s1",
    });
  });

  it("requires the fields a session start needs", () => {
    for (const missing of ["sessionId", "cwd", "prompt"]) {
      const command: Record<string, string> = { type: "session.start", sessionId: "s1", cwd: "C:\\a", prompt: "hi" };
      command[missing] = "";
      assert.throws(() => parseCommand(JSON.stringify(command)), new RegExp(`${missing} must be a non-empty string`));
    }
  });

  it("accepts a folder to work in and refuses an empty one", () => {
    const start = { type: "session.start", sessionId: "s1", cwd: "C:\\a", workFolder: "C:\\a\\b", prompt: "hi" };
    assert.deepEqual(parseCommand(JSON.stringify(start)), start);
    assert.throws(() => parseCommand(JSON.stringify({ ...start, workFolder: "" })), /workFolder must be/);
  });

  it("accepts a port for the session and refuses one that isn't", () => {
    const start = { type: "session.start", sessionId: "s1", cwd: "C:\\a", prompt: "hi", port: 5174 };
    assert.deepEqual(parseCommand(JSON.stringify(start)), start);
    for (const port of [0, 70000, 51.5, "5174"]) {
      assert.throws(() => parseCommand(JSON.stringify({ ...start, port })), /port must be/);
    }
  });

  it("requires a session id to stop", () => {
    assert.throws(() => parseCommand('{"type":"session.stop"}'), /sessionId must be a non-empty string/);
  });

  it("accepts a permission answer", () => {
    for (const decision of ["allow", "deny"]) {
      const line = JSON.stringify({ type: "permission.respond", sessionId: "s1", requestId: "t1", decision });
      assert.deepEqual(parseCommand(line), JSON.parse(line));
    }
  });

  it("requires a known decision and both ids to answer a permission request", () => {
    const answer = { type: "permission.respond", sessionId: "s1", requestId: "t1", decision: "allow" };
    assert.throws(
      () => parseCommand(JSON.stringify({ ...answer, decision: "maybe" })),
      /decision must be allow or deny/,
    );
    assert.throws(() => parseCommand(JSON.stringify({ ...answer, decision: undefined })), /decision must be/);
    assert.throws(() => parseCommand(JSON.stringify({ ...answer, requestId: "" })), /requestId must be/);
    assert.throws(() => parseCommand(JSON.stringify({ ...answer, sessionId: undefined })), /sessionId must be/);
  });

  it("accepts edited input only as an object that comes with allow", () => {
    const answer = { type: "permission.respond", sessionId: "s1", requestId: "t1", decision: "allow" };
    const edited = JSON.stringify({ ...answer, input: { command: "npm test" } });
    assert.deepEqual(parseCommand(edited), JSON.parse(edited));
    for (const input of [[], "npm test", null]) {
      assert.throws(() => parseCommand(JSON.stringify({ ...answer, input })), /input must be an object/);
    }
    assert.throws(
      () => parseCommand(JSON.stringify({ ...answer, decision: "deny", input: {} })),
      /only comes with allow/,
    );
  });

  it("accepts a folder to give only with allow", () => {
    const answer = { type: "permission.respond", sessionId: "s1", requestId: "t1", decision: "allow", folder: "C:\\a" };
    assert.deepEqual(parseCommand(JSON.stringify(answer)), answer);
    assert.throws(() => parseCommand(JSON.stringify({ ...answer, decision: "deny" })), /folder/);
    assert.throws(() => parseCommand(JSON.stringify({ ...answer, folder: "" })), /folder/);
  });

  it("accepts what a session may use and spend, at its start and later", () => {
    const options = { folders: ["C:\\b"], fallbackModel: "haiku", fastMode: true, limit: 5, outputStyle: null };
    const start = { type: "session.start", sessionId: "s1", cwd: "C:\\a", prompt: "hi", options, spent: 1.2 };
    assert.deepEqual(parseCommand(JSON.stringify(start)), start);
    const change = { type: "session.setOptions", sessionId: "s1", options };
    assert.deepEqual(parseCommand(JSON.stringify(change)), change);
    for (const wrong of [
      { ...options, folders: [""] },
      { ...options, fallbackModel: 3 },
      { ...options, fastMode: "yes" },
      { ...options, limit: 0 },
      { ...options, outputStyle: "" },
      undefined,
    ]) {
      assert.throws(() => parseCommand(JSON.stringify({ ...change, options: wrong })));
    }
  });

  it("accepts always only with a plain allow", () => {
    const answer = { type: "permission.respond", sessionId: "s1", requestId: "t1", decision: "allow", always: true };
    assert.deepEqual(parseCommand(JSON.stringify(answer)), answer);
    for (const bad of [
      { ...answer, always: "yes" },
      { ...answer, always: false },
      { ...answer, decision: "deny" },
      { ...answer, input: { command: "ls" } },
    ]) {
      assert.throws(() => parseCommand(JSON.stringify(bad)), /always only comes/);
    }
  });

  it("accepts a permission mode to start in or switch to", () => {
    const start = { type: "session.start", sessionId: "s1", cwd: "C:\\a", prompt: "hi", permissionMode: "plan" };
    assert.deepEqual(parseCommand(JSON.stringify(start)), start);
    const switchMode = { type: "session.setMode", sessionId: "s1", mode: "auto" };
    assert.deepEqual(parseCommand(JSON.stringify(switchMode)), switchMode);
  });

  it("refuses modes the app doesn't offer", () => {
    for (const mode of ["bypassPermissions", "dontAsk", "", undefined]) {
      assert.throws(
        () => parseCommand(JSON.stringify({ type: "session.setMode", sessionId: "s1", mode })),
        /mode must be one of default, acceptEdits, plan, auto/,
      );
    }
    assert.throws(
      () =>
        parseCommand(
          JSON.stringify({
            type: "session.start",
            sessionId: "s1",
            cwd: "C:\\a",
            prompt: "hi",
            permissionMode: "dontAsk",
          }),
        ),
      /mode must be one of/,
    );
  });

  it("accepts a request for what fills a session, with the connectors turned off in it", () => {
    const read = {
      type: "context.read",
      sessionId: "s1",
      cwd: "C:\\work",
      resume: true,
      withoutConnectors: ["Linear"],
    };
    assert.deepEqual(parseCommand(JSON.stringify(read)), read);
    assert.throws(() => parseCommand(JSON.stringify({ ...read, withoutConnectors: [""] })), /withoutConnectors/);
  });

  it("accepts a model to start with or switch to, and a request for the model list", () => {
    const start = { type: "session.start", sessionId: "s1", cwd: "C:\\a", prompt: "hi", model: "sonnet" };
    assert.deepEqual(parseCommand(JSON.stringify(start)), start);
    const switchModel = { type: "session.setModel", sessionId: "s1", model: "claude-opus-4-8" };
    assert.deepEqual(parseCommand(JSON.stringify(switchModel)), switchModel);
    assert.deepEqual(parseCommand('{"type":"models.list"}'), { type: "models.list" });
    assert.throws(() => parseCommand('{"type":"commands.list"}'), /cwd/);
  });

  it("accepts a request for the plan's usage", () => {
    assert.deepEqual(parseCommand('{"type":"plan.usage"}'), { type: "plan.usage" });
  });

  it("accepts an effort level to start with, to switch to, or null to go back to the default", () => {
    const start = { type: "session.start", sessionId: "s1", cwd: "C:\\a", prompt: "hi", effort: "xhigh" };
    assert.deepEqual(parseCommand(JSON.stringify(start)), start);
    for (const effort of ["max", null]) {
      const switchEffort = { type: "session.setEffort", sessionId: "s1", effort };
      assert.deepEqual(parseCommand(JSON.stringify(switchEffort)), switchEffort);
    }
  });

  it("refuses unknown effort levels", () => {
    for (const effort of ["extreme", "", 3, undefined]) {
      assert.throws(
        () => parseCommand(JSON.stringify({ type: "session.setEffort", sessionId: "s1", effort })),
        /effort must be one of low, medium, high, xhigh, max/,
      );
    }
  });

  it("requires a model name to switch to", () => {
    for (const model of ["", 7, undefined]) {
      assert.throws(
        () => parseCommand(JSON.stringify({ type: "session.setModel", sessionId: "s1", model })),
        /model must be a non-empty string/,
      );
    }
    assert.throws(
      () =>
        parseCommand(JSON.stringify({ type: "session.start", sessionId: "s1", cwd: "C:\\a", prompt: "hi", model: "" })),
      /model must be a non-empty string/,
    );
  });

  it("parses a hand off draft request", () => {
    const draft = { type: "handoff.draft", requestId: "r1", sessionId: "s1", cwd: "C:\\a", spent: 0.5 };
    assert.deepEqual(parseCommand(JSON.stringify(draft)), draft);
    assert.throws(() => parseCommand(JSON.stringify({ ...draft, sessionId: "" })), /sessionId/);
    assert.throws(() => parseCommand(JSON.stringify({ type: "handoff.stop" })), /requestId/);
  });

  it("parses a commit draft request", () => {
    const draft = { type: "commit.draft", requestId: "r1", cwd: "C:\\a", diff: "diff --git", recent: ["fix: x"] };
    assert.deepEqual(parseCommand(JSON.stringify(draft)), draft);
    assert.throws(() => parseCommand(JSON.stringify({ ...draft, diff: "" })), /diff/);
    assert.throws(() => parseCommand(JSON.stringify({ ...draft, recent: [1] })), /recent/);
  });

  it("parses a request to review changes, and to stop it", () => {
    const files = [{ path: "a.ts", status: "M", patch: "@@ -1 +1 @@" }];
    const start = { type: "review.start", sessionId: "s1", cwd: "C:\\a", files, known: [] };
    assert.deepEqual(parseCommand(JSON.stringify(start)), start);
    assert.throws(() => parseCommand(JSON.stringify({ ...start, files: [] })), /files/);
    assert.throws(() => parseCommand(JSON.stringify({ ...start, files: [{ path: "a.ts", status: "M" }] })), /files/);
    assert.throws(() => parseCommand(JSON.stringify({ ...start, known: [{ line: 1 }] })), /known/);
    assert.throws(() => parseCommand(JSON.stringify({ type: "review.stop" })), /sessionId/);
  });

  it("parses a start that isn't kept as a session", () => {
    const start = { type: "session.start", sessionId: "try-1", cwd: "C:\\a", prompt: "hi" };
    const trial = { ...start, trial: { withoutUserSettings: true } };
    assert.deepEqual(parseCommand(JSON.stringify(trial)), trial);
    assert.throws(() => parseCommand(JSON.stringify({ ...start, trial: true })), /trial/);
  });

  it("parses a skill draft request", () => {
    const draft = { type: "skill.draft", requestId: "r1", cwd: "C:\\a", kind: "agent", need: "Release notes" };
    assert.deepEqual(parseCommand(JSON.stringify(draft)), draft);
    assert.throws(() => parseCommand(JSON.stringify({ ...draft, need: "" })), /need/);
    assert.throws(() => parseCommand(JSON.stringify({ ...draft, kind: "hook" })), /kind/);
  });

  it("takes what the preview has to ask the user, for a website only", () => {
    const answer = { type: "preview.respond", requestId: "r1" };
    const ask = { kind: "act", origin: "https://shop.test", what: "Save" };
    assert.deepEqual(parseCommand(JSON.stringify({ ...answer, ask })), { ...answer, ask });
    assert.throws(() => parseCommand(JSON.stringify({ ...answer, ask: { ...ask, kind: "all" } })), /website/);
    assert.throws(() => parseCommand(JSON.stringify({ ...answer, ask: { kind: "site" } })), /website/);
  });

  it("rejects unknown and removed commands", () => {
    assert.throws(() => parseCommand('{"type":"ping"}'), /unknown command type: ping/);
    assert.throws(() => parseCommand('{"type":"shutdown"}'), /unknown command type: shutdown/);
  });

  it("rejects anything that isn't a command object", () => {
    assert.throws(() => parseCommand("[]"), /must be an object with a type/);
    assert.throws(() => parseCommand("null"), /must be an object with a type/);
    assert.throws(() => parseCommand('{"sessionId":"s1"}'), /must be an object with a type/);
    assert.throws(() => parseCommand("{oops"), SyntaxError);
  });
});

it("takes a message of attachments alone, but not an empty one", () => {
  const start = { type: "session.start", sessionId: "s", cwd: "C:\\work", prompt: "" };
  const attachments = [{ kind: "file", name: "a.txt", path: "C:\\a.txt" }];
  assert.ok(parseCommand(JSON.stringify({ ...start, attachments })));
  assert.throws(() => parseCommand(JSON.stringify({ ...start, attachments: [] })), /prompt/);
  assert.throws(() => parseCommand(JSON.stringify({ ...start, attachments: [{ kind: "odd" }] })), /attachments/);
  const queue = (message: object) => JSON.stringify({ type: "session.queue", sessionId: "s", messages: [message] });
  assert.ok(parseCommand(queue({ id: "1", text: "", attachments })));
  assert.throws(() => parseCommand(queue({ id: "1", text: "" })), /messages/);
});

it("wants the whole line in a question about a saved command", () => {
  const respond = (ask: unknown) =>
    parseCommand(JSON.stringify({ type: "command.respond", requestId: "r1", ...(ask !== undefined && { ask }) }));
  const line = { name: "Web app", command: "npm run dev", folder: "" };
  assert.equal(respond(undefined).type, "command.respond");
  assert.equal(respond({ ...line, was: { command: "vite", folder: "web" } }).type, "command.respond");
  for (const broken of ["Web app", null, { name: "Web app" }, { ...line, was: "vite" }]) {
    assert.throws(() => respond(broken), /ask/);
  }
});
