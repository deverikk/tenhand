import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { SessionMessage } from "@anthropic-ai/claude-agent-sdk";
import { transcriptText } from "./transcript.ts";

const entry = (type: SessionMessage["type"], message: unknown, parent: string | null = null): SessionMessage => ({
  type,
  uuid: "u",
  session_id: "s1",
  message,
  parent_tool_use_id: parent,
  parent_agent_id: null,
});

describe("transcriptText", () => {
  it("keeps prompts and replies", () => {
    const text = transcriptText([
      entry("user", { role: "user", content: "Fix the login bug" }),
      entry("assistant", {
        content: [
          { type: "thinking", thinking: "Hmm" },
          { type: "text", text: "Found it. " },
          { type: "tool_use", name: "Edit", input: {} },
        ],
      }),
      entry("user", { content: [{ type: "tool_result", content: "ok" }] }),
      entry("user", { content: [{ type: "text", text: "Thanks" }] }),
    ]);
    assert.equal(text, "Fix the login bug\n\nFound it.\n\nThanks");
  });

  it("leaves out subagents, system entries and messages Claude Code wrote itself", () => {
    const text = transcriptText([
      entry("user", { content: "<command-name>/clear</command-name>" }),
      entry("user", { content: "[Request interrupted by user]" }),
      entry("system", { content: "Compacted" }),
      entry("assistant", { content: [{ type: "text", text: "From a subagent" }] }, "toolu_1"),
      entry("assistant", null),
    ]);
    assert.equal(text, "");
  });
});
