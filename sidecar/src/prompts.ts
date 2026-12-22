import type { SessionMessage } from "@anthropic-ai/claude-agent-sdk";

const REMINDERS = /^(?:\s*<system-reminder>[\s\S]*?<\/system-reminder>)+\s*/;
// Terminal commands such as /model start with their name instead, and aren't prompts.
const SLASH_COMMAND =
  /^\s*<command-message>[\s\S]*?<\/command-message>\s*<command-name>([\s\S]*?)<\/command-name>(?:\s*<command-args>([\s\S]*)<\/command-args>)?/;

export function typedText(text: string): string {
  const typed = text.replace(REMINDERS, "");
  const [command, name, args = ""] = SLASH_COMMAND.exec(typed) ?? [];
  return command ? `${name} ${args}`.trim() : typed;
}

/** Claude Code saves a prompt with notes for Claude in front of it, and a slash command as tags. */
export function asTyped(entry: SessionMessage): SessionMessage {
  const message = entry.message as { content?: unknown } | null;
  if (entry.type !== "user" || !message) return entry;
  const { content } = message;
  if (typeof content === "string") {
    const text = typedText(content);
    return text === content ? entry : { ...entry, message: { ...message, content: text } };
  }
  if (!Array.isArray(content)) return entry;
  const typed = content.flatMap((block: { type?: unknown; text?: unknown } | null) => {
    if (block?.type !== "text" || typeof block.text !== "string") return [block];
    const text = typedText(block.text);
    if (text === block.text) return [block];
    return text ? [{ ...block, text }] : [];
  });
  return { ...entry, message: { ...message, content: typed } };
}
