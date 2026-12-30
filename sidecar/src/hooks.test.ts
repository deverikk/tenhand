import assert from "node:assert/strict";
import { test } from "node:test";
import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { HookReports, withEvents } from "./hooks.ts";
import type { HistoryMessage } from "./protocol.ts";

const said = (type: string, uuid: string, content: unknown, timestamp = "2026-12-24T10:00:00Z") =>
  ({ type, uuid, message: { content }, timestamp }) as unknown as HistoryMessage;
const attached = (uuid: string, parentUuid: string | null, attachment: object, fields = {}) => ({
  uuid,
  parentUuid,
  attachment,
  timestamp: "2026-12-24T09:59:59Z",
  ...fields,
});
const hook = (type: string, event: string, fields: object) => ({ type, hookName: event, hookEvent: event, ...fields });
const shown = (messages: HistoryMessage[]) =>
  messages.map((message) => {
    const event = message as unknown as { subtype?: string; hook_name?: string };
    return event.subtype === "hook_response" ? event.hook_name : (event.subtype ?? message.uuid);
  });

test("reports a hook once, with how long it took and only so much of what it wrote", () => {
  const reports = new HookReports();
  const system = (subtype: string, fields = {}) =>
    ({ type: "system", subtype, hook_id: "h", ...fields }) as unknown as SDKMessage;
  assert.equal(reports.pass(system("hook_started")), null);
  assert.equal(reports.pass(system("hook_progress")), null);
  const passed = reports.pass(system("hook_response", { stdout: "x".repeat(20_000), stderr: "", output: "x" }));
  assert.ok(passed && "ms" in passed && typeof passed.ms === "number" && passed.ms < 1000);
  assert.ok("stdout" in passed && passed.stdout.length < 11_000);
  const other = system("init");
  assert.equal(reports.pass(other), other);
});

test("puts hooks and memories back where they ran", () => {
  const messages = [
    said("user", "u1", "Build it"),
    said("assistant", "a1", [{ type: "tool_use", id: "t1" }]),
    said("user", "r1", [{ type: "tool_result", tool_use_id: "t1", content: "hi" }]),
    said("assistant", "a2", [{ type: "text", text: "Done" }]),
  ];
  const entries = [
    attached("x0", null, hook("hook_success", "SessionStart", { stdout: "Hello", exitCode: 0 })),
    attached("x1", "u1", { type: "date" }),
    attached("x2", "x1", hook("hook_additional_context", "UserPromptSubmit", { content: ["Tax"] })),
    attached("x3", "x2", { type: "relevant_memories", memories: [{ path: "C:\\m\\tax.md", content: "" }] }),
    attached("x4", "elsewhere", hook("hook_cancelled", "PostToolUse", { toolUseID: "t1" })),
    attached("x5", "rewound", hook("hook_cancelled", "Stop", {})),
    attached("x6", "a2", hook("hook_success", "Stop", { hookKinds: ["DesktopHookText"] })),
    attached("x7", "a2", hook("hook_success", "Stop", {}), { isSidechain: true }),
  ];
  const all = withEvents(messages, entries);
  assert.deepEqual(shown(all), [
    "u1",
    "SessionStart",
    "UserPromptSubmit",
    "memory_recall",
    "a1",
    "PostToolUse",
    "r1",
    "a2",
  ]);
  assert.partialDeepStrictEqual(all[2], { stdout: '{"hookSpecificOutput":{"additionalContext":"Tax"}}', exit_code: 0 });
});

test("reads a refused step from its result, and leaves out the command", () => {
  const content = "PreToolUse:Write hook error: [node check.js; exit 2]: Found a key\n";
  const messages = [
    said("assistant", "a1", [{ type: "tool_use", id: "t1" }]),
    said("user", "r1", [{ type: "tool_result", tool_use_id: "t1", is_error: true, content }]),
  ];
  const all = withEvents(messages, []);
  assert.deepEqual(shown(all), ["a1", "PreToolUse:Write", "r1"]);
  assert.partialDeepStrictEqual(all[1], { stderr: "Found a key\n", exit_code: 2 });
  const plain = [
    { type: "tool_result", tool_use_id: "t1", is_error: true, content: "PreToolUse:Write hook error: No" },
  ];
  assert.partialDeepStrictEqual(withEvents([messages[0], said("user", "r1", plain)], [])[1], { stderr: "No" });
  const blocking = { blockingError: { blockingError: "[npm test]: 2 failed" }, toolUseID: "t1" };
  const [, after] = withEvents(messages.slice(0, 1), [
    attached("x", null, hook("hook_blocking_error", "PostToolUse", blocking)),
  ]);
  assert.partialDeepStrictEqual(after, { stderr: "2 failed", exit_code: 2 });
});

test("leaves out the app's own hooks, which run no command", () => {
  const ended = (fields: object) =>
    ({
      type: "system",
      subtype: "hook_response",
      hook_id: "h",
      hook_event: "PostToolUse",
      hook_name: "PostToolUse:Write",
      outcome: "success",
      stdout: "",
      stderr: "",
      ...fields,
    }) as unknown as SDKMessage;
  assert.equal(new HookReports().pass(ended({})), null);
  assert.ok(new HookReports().pass(ended({ exit_code: 0 })));
  assert.ok(new HookReports().pass(ended({ outcome: "error" })));
});

test("puts what Claude Code said back where it said it", () => {
  const messages = [said("user", "u1", "Go"), said("assistant", "a1", [{ type: "text", text: "Done" }])];
  const notice = (uuid: string, parentUuid: string, fields = {}) => ({
    uuid,
    parentUuid,
    subtype: "informational",
    content: "Made room",
    level: "notice",
    ...fields,
  });
  const all = withEvents(messages, [notice("n1", "u1"), notice("n2", "a1", { isSidechain: true })]);
  assert.deepEqual(shown(all), ["u1", "informational", "a1"]);
  assert.partialDeepStrictEqual(all[1], { content: "Made room", level: "notice" });
});
