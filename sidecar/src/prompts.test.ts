import assert from "node:assert/strict";
import { test } from "node:test";
import type { SessionMessage } from "@anthropic-ai/claude-agent-sdk";
import { asTyped, typedText } from "./prompts.ts";

const NOTE = "<system-reminder>\nWorktree name: a\n</system-reminder>\n";
const user = (content: unknown) =>
  ({ type: "user", uuid: "u", message: { role: "user", content } }) as unknown as SessionMessage;
const contentOf = (entry: SessionMessage) => (entry.message as { content: unknown }).content;

test("takes the notes in front of a prompt away", () => {
  assert.equal(typedText(`${NOTE}${NOTE}\nFix the bug`), "Fix the bug");
  assert.equal(typedText(NOTE), "");
});

test("keeps a note the user wrote about", () => {
  const text = `What is this?\n${NOTE}`;
  assert.equal(typedText(text), text);
});

test("shows a slash command as it was typed", () => {
  const command = "<command-message>design</command-message>\n<command-name>/design</command-name>";
  assert.equal(typedText(`${command}\n<command-args>a board\nwith tabs</command-args>`), "/design a board\nwith tabs");
  assert.equal(typedText(`${NOTE}${command}`), "/design");
});

test("leaves terminal commands alone", () => {
  const text = "<command-name>/model</command-name>\n<command-message>model</command-message>";
  assert.equal(typedText(text), text);
});

test("cleans each block and drops the ones that were only notes", () => {
  const image = { type: "image", source: {} };
  const blocks = [{ type: "text", text: NOTE }, image, { type: "text", text: `${NOTE}Look` }];
  assert.deepEqual(contentOf(asTyped(user(blocks))), [image, { type: "text", text: "Look" }]);
  assert.equal(contentOf(asTyped(user(`${NOTE}Look`))), "Look");
});

test("leaves replies and tool results alone", () => {
  const reply = { ...user(`${NOTE}Look`), type: "assistant" } as SessionMessage;
  assert.equal(asTyped(reply), reply);
  const results = [{ type: "tool_result", tool_use_id: "t", content: NOTE }];
  assert.deepEqual(contentOf(asTyped(user(results))), results);
});
