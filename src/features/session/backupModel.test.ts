import { expect, it } from "vitest";
import { tookOver, writtenBy } from "./backupModel";
import type { SDKMessage } from "./protocol";

const said = (model: string, parent: string | null = null) =>
  ({ type: "assistant", parent_tool_use_id: parent, message: { model, content: [] } }) as unknown as SDKMessage;

it("reads who wrote a message, except a subagent's", () => {
  expect(writtenBy(said("claude-opus-5-5"))).toBe("claude-opus-5-5");
  expect(writtenBy(said("claude-haiku-5-5", "agent"))).toBeNull();
  expect(writtenBy({ type: "result" } as SDKMessage)).toBeNull();
});

it("tells the backup model from the session's own", () => {
  expect(tookOver("claude-sonnet-5-5-20260901", "claude-opus-5-5", "claude-sonnet-5-5")).toBe(true);
  expect(tookOver("claude-opus-5-5", "claude-opus-5-5", "claude-sonnet-5-5")).toBe(false);
  expect(tookOver("claude-haiku-5-5", "claude-opus-5-5", "claude-sonnet-5-5")).toBe(false);
});
