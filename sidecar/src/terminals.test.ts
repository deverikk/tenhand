import { strict as assert } from "node:assert";
import { test } from "node:test";
import type { PermissionReply, TerminalReply } from "./protocol.ts";
import { readTerminal, type TerminalAsk } from "./terminals.ts";

function read(replies: TerminalReply[], answer: PermissionReply | null = null) {
  const requests: unknown[] = [];
  const asked: TerminalAsk[] = [];
  const result = readTerminal(
    { terminal: "App", reason: "To see the error", lines: 40 },
    async (request) => {
      requests.push(request);
      return replies[requests.length - 1];
    },
    async (ask) => {
      asked.push(ask);
      return answer;
    },
  );
  return result.then(({ content, isError }) => ({ text: content[0].text, isError, requests, asked }));
}

test("a terminal the user opened up is read without asking", async () => {
  const { text, isError, asked } = await read([{ text: "Error: no such module" }]);
  assert.deepEqual([text, isError, asked], ["Error: no such module", false, []]);
});

test("otherwise the user is asked, and may allow it for the session", async () => {
  const once = await read([{ ask: "App" }, { text: "ready" }], { decision: "allow" });
  assert.equal(once.text, "ready");
  assert.deepEqual(once.asked, [
    {
      toolName: "mcp__tenhand__terminal_read",
      input: { terminal: "App", lines: 40 },
      title: "Claude wants to read “App”",
      description: "To see the error",
    },
  ]);
  assert.deepEqual(once.requests, [
    { terminal: "App", lines: 40 },
    { terminal: "App", lines: 40, allowed: "once" },
  ]);
  const session = await read([{ ask: "App" }, { text: "ready" }], { decision: "allow", always: true });
  assert.deepEqual(session.requests[1], { terminal: "App", lines: 40, allowed: "session" });
});

test("nothing is read when the user says no or the session stops", async () => {
  const denied = await read([{ ask: "App" }], { decision: "deny", reason: "Look at the log instead" });
  assert.equal(denied.isError, true);
  assert.match(denied.text, /denied this and said:\nLook at the log instead/);
  assert.equal(denied.requests.length, 1);
  const stopped = await read([{ ask: "App" }]);
  assert.equal(stopped.isError, true);
  assert.equal(stopped.requests.length, 1);
});
