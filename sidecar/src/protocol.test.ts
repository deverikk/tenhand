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
      tools: ["Read"],
    });
    assert.deepEqual(parseCommand(line), JSON.parse(line));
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

  it("requires a session id to stop", () => {
    assert.throws(() => parseCommand('{"type":"session.stop"}'), /sessionId must be a non-empty string/);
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
