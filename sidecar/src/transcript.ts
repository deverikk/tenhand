import type { SessionMessage } from "@anthropic-ai/claude-agent-sdk";

// User messages Claude Code wrote itself: command output, interrupt markers, reports.
const INJECTED = /^(<[a-z-]+>|\[Request interrupted)/;

// The prompts and replies of a session, as plain text for the search index.
export function transcriptText(messages: SessionMessage[]): string {
  const parts: string[] = [];
  for (const entry of messages) {
    if (entry.parent_tool_use_id || entry.type === "system") continue;
    for (const text of textsOf(entry.message)) {
      const trimmed = text.trim();
      if (trimmed && !(entry.type === "user" && INJECTED.test(trimmed))) parts.push(trimmed);
    }
  }
  return parts.join("\n\n");
}

function textsOf(message: unknown): string[] {
  const content = (message as { content?: unknown } | null)?.content;
  if (typeof content === "string") return [content];
  if (!Array.isArray(content)) return [];
  return content.flatMap((block: unknown) => {
    const { type, text } = (block ?? {}) as { type?: unknown; text?: unknown };
    return type === "text" && typeof text === "string" ? [text] : [];
  });
}
