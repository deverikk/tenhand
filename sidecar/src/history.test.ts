import assert from "node:assert/strict";
import { test } from "node:test";
import type { SessionMessage } from "@anthropic-ai/claude-agent-sdk";
import { markMidTurn, mayHoldMidTurn, withEarlier } from "./history.ts";

const user = (uuid: string, parentUuid: string | null, content: unknown, more = {}) => ({
  type: "user",
  uuid,
  parentUuid,
  message: { content },
  ...more,
});
const reply = (uuid: string, parentUuid: string, id: string, content: unknown) => ({
  type: "assistant",
  uuid,
  parentUuid,
  message: { id, content },
});
const call = (id: string) => [{ type: "tool_use", id, name: "Read", input: {} }];
const result = (id: string) => [{ type: "tool_result", tool_use_id: id, content: "ok" }];
const boundary = (uuid: string, logicalParentUuid: string) => ({
  type: "system",
  subtype: "compact_boundary",
  uuid,
  parentUuid: null,
  logicalParentUuid,
  compactMetadata: { trigger: "auto", preTokens: 168000, postTokens: 32000, durationMs: 41000 },
});
const sdk = (type: string, uuid: string) => ({ type, uuid, message: {} }) as unknown as SessionMessage;
const ids = (messages: SessionMessage[] | null) => messages?.map((message) => message.uuid);

test("puts the messages from before a compaction back", () => {
  const entries = [
    user("u1", null, "Build it"),
    reply("a1", "u1", "m1", call("t1")),
    reply("a2", "a1", "m1", call("t2")),
    user("r1", "a1", result("t1")),
    user("r2", "a2", result("t2")),
    user("rewound", "u1", "A message that was rewound"),
    boundary("b1", "r2"),
    user("s1", "b1", "This session is being continued", { isCompactSummary: true }),
    user("u2", "s1", "Go on"),
  ];
  const messages = withEarlier("s", [sdk("system", "b1"), sdk("user", "s1"), sdk("user", "u2")], entries);
  assert.deepEqual(ids(messages), ["u1", "a1", "a2", "r1", "r2", "b1", "u2"]);
  assert.partialDeepStrictEqual(messages![5], {
    type: "system",
    subtype: "compact_boundary",
    compact_metadata: { pre_tokens: 168000, post_tokens: 32000, duration_ms: 41000 },
    summary: "This session is being continued",
  });
});

test("finds a summary that was made before the compaction", () => {
  const made = { preservedSegment: { anchorUuid: "s1" } };
  const entries = [
    user("u1", null, "Build it"),
    user("s1", "u1", [{ type: "text", text: "Made early" }], { isCompactSummary: true }),
    { ...boundary("b1", "u1"), compactMetadata: made },
    user("s2", "elsewhere", "Another one", { isCompactSummary: true }),
  ];
  assert.partialDeepStrictEqual(withEarlier("s", [sdk("system", "b1")], entries)?.at(-1), { summary: "Made early" });
});

test("follows several compactions and doesn't repeat messages that were kept", () => {
  const entries = [
    user("u1", null, "First"),
    boundary("b1", "u1"),
    user("s1", "b1", "Summary", { isCompactSummary: true }),
    user("u2", "s1", "Second"),
    user("kept", "u2", "Kept"),
    boundary("b2", "kept"),
    user("s2", "b2", "Summary", { isCompactSummary: true }),
    user("u3", "kept", "Third"),
  ];
  const shown = [sdk("system", "b2"), sdk("user", "s2"), sdk("user", "kept"), sdk("user", "u3")];
  assert.deepEqual(ids(withEarlier("s", shown, entries)), ["u1", "b1", "u2", "kept", "b2", "u3"]);
});

test("leaves the messages alone when the transcript has no such compaction", () => {
  assert.equal(withEarlier("s", [sdk("system", "b1"), sdk("user", "u1")], []), null);
});

const queued = (uuid: string, parentUuid: string, source: string, prompt: string, commandMode = "prompt") => ({
  type: "attachment",
  uuid,
  parentUuid,
  attachment: { type: "queued_command", prompt, source_uuid: source, commandMode },
});

test("marks the messages Claude read while it worked", () => {
  const messages = [
    { ...sdk("user", "u1"), message: { content: "Build it" } },
    { ...sdk("user", "r1"), message: { content: result("t1") } },
    { ...sdk("user", "q1"), message: { content: "And the date" } },
  ] as SessionMessage[];
  assert.equal(mayHoldMidTurn(messages), true);
  assert.equal(mayHoldMidTurn(messages.slice(0, 2)), false);
  const marked = markMidTurn(messages, [
    queued("x1", "r1", "q1", "And the date"),
    queued("x2", "r1", "r1", "A task finished", "task-notification"),
  ]);
  assert.deepEqual(
    marked.map((message) => message.midTurn ?? false),
    [false, false, true],
  );
});

test("keeps messages read mid-turn from before a compaction", () => {
  const entries = [
    user("u1", null, "Build it"),
    user("r1", "u1", result("t1")),
    queued("x1", "r1", "q1", "And the date"),
    boundary("b1", "x1"),
  ];
  const messages = withEarlier("s", [sdk("system", "b1")], entries);
  assert.deepEqual(ids(messages), ["u1", "r1", "q1", "b1"]);
  assert.deepEqual(messages![2].message, { role: "user", content: "And the date" });
});

test("finds the messages before a compaction that names an entry which was never saved", () => {
  const entries = [
    user("u1", null, "Build it"),
    reply("a1", "u1", "m1", [{ type: "text", text: "Built" }]),
    boundary("b1", "lost"),
    user("u2", "b1", "Go on"),
    reply("a2", "u2", "m2", [{ type: "text", text: "Going" }]),
    user("side", "a2", "A subagent's prompt", { isSidechain: true }),
    boundary("b2", "lost too"),
    user("u3", "b2", "And on"),
  ];
  const messages = withEarlier("s", [sdk("system", "b2"), sdk("user", "u3")], entries);
  assert.deepEqual(ids(messages), ["u1", "a1", "b1", "u2", "a2", "b2", "u3"]);
});
