import assert from "node:assert/strict";
import { test } from "node:test";
import type { SessionMessage } from "@anthropic-ai/claude-agent-sdk";
import { describe } from "./subagents.ts";

const at = (timestamp: string, parent: string | null = null) =>
  ({
    type: "assistant",
    uuid: timestamp,
    message: {},
    parent_tool_use_id: parent,
    timestamp,
  }) as unknown as SessionMessage;
const steps = [at("2026-12-22T15:35:15.200Z"), at("2026-12-22T15:35:33.200Z")];

test("ties a subagent to the step that started it, with how long it worked", () => {
  assert.deepEqual(describe("a1", steps, '{"toolUseId":"toolu_1","finished":true}'), {
    taskId: "a1",
    toolId: "toolu_1",
    messages: steps,
    finished: true,
    ms: 18_000,
  });
});

test("knows one that never got to its end", () => {
  assert.equal(describe("a1", steps, '{"toolUseId":"toolu_1","finished":false}')?.finished, false);
});

test("goes by its messages when nothing else says where it was started", () => {
  assert.equal(describe("a1", [at("2026-12-22T15:35:15.200Z", "toolu_2")], "{")?.toolId, "toolu_2");
  assert.equal(describe("a1", steps, "null"), null);
});
