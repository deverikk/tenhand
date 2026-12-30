import type { HistoryMessage, SessionMessage } from "./protocol.ts";

// The app and the sidecar both have to know where a turn starts, so a chat can be loaded in parts.

/** What a stopped turn is carried on with, which isn't a message of the user's. */
export const RESUME_PROMPT = "Continue from where you left off.";

// Claude Code also writes user messages it made itself: command output, interrupt markers, reports.
const INJECTED = /^(<[a-z-]+>|\[Request interrupted)/;

/** What the user said in a message, or null when it isn't from them. */
export function promptOf(entry: SessionMessage): string | null {
  if (entry.type !== "user") return null;
  const { origin } = entry as { origin?: { kind?: string } };
  if (origin && origin.kind !== "human") return null;
  const { content } = entry.message as { content: string | { type: string; text?: string }[] };
  if (typeof content !== "string" && content.some((block) => block.type === "tool_result")) return null;
  const text = (
    typeof content === "string" ? content : content.map((block) => (block.type === "text" ? block.text : "")).join("\n")
  ).trim();
  if (!text) return (entry as HistoryMessage).attachments?.length ? "" : null;
  return INJECTED.test(text) ? null : text;
}

/** Whether a message starts a turn, given whether there is a turn before it. */
export function startsTurn(entry: HistoryMessage, prompt: string | null, follows: boolean): boolean {
  if (!follows) return prompt !== null || entry.type === "assistant";
  return prompt !== null && prompt !== RESUME_PROMPT && !entry.midTurn;
}

export function turnStarts(messages: HistoryMessage[]): number[] {
  const starts: number[] = [];
  messages.forEach((entry, index) => {
    if (!entry.parent_tool_use_id && startsTurn(entry, promptOf(entry), starts.length > 0)) starts.push(index);
  });
  return starts;
}

const NOTICE = /^\s*<task-notification>/;

/** The reports in a message about background tasks that ended. */
export function noticesIn({ type, message }: SessionMessage): string[] {
  if (type !== "user") return [];
  const content = (message as { content?: unknown } | null)?.content;
  const texts = Array.isArray(content) ? content.map((block: { text?: unknown } | null) => block?.text) : [content];
  return texts.filter((text): text is string => typeof text === "string" && NOTICE.test(text));
}

export const tagged = (note: string, tag: string) =>
  new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(note)?.[1].trim() ?? "";
