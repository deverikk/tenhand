import type { SDKMessage } from "./protocol";

/** The model that writes this message, when it is Claude's own. */
export function writtenBy(message: SDKMessage): string | null {
  if (!("parent_tool_use_id" in message) || message.parent_tool_use_id) return null;
  if (message.type === "assistant") return message.message.model;
  return message.type === "stream_event" && message.event.type === "message_start" ? message.event.message.model : null;
}

// Claude Code may name a model with the date of its version.
const same = (one: string, other: string) => one === other || one.startsWith(other) || other.startsWith(one);

export const tookOver = (by: string, own: string, backup: string) => same(by, backup) && !same(by, own);
