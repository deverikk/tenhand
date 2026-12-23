import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { getSubagentMessages, listSubagents, type SessionMessage } from "@anthropic-ai/claude-agent-sdk";
import { transcriptPath } from "./inspect.ts";
import type { SavedSubagent } from "./protocol.ts";

const HAS_SUBAGENT = new Set(["Agent", "Task"]);

const startsSubagent = (message: SessionMessage) => {
  const content = (message.message as { content?: unknown } | null)?.content;
  return (
    message.type === "assistant" &&
    Array.isArray(content) &&
    content.some((block: { type?: unknown; name?: unknown } | null) =>
      block?.type === "tool_use" ? HAS_SUBAGENT.has(String(block.name)) : false,
    )
  );
};

/** What the subagents a session started did, each kept by Claude Code in a transcript of its own. */
export async function savedSubagents(sessionId: string, messages: SessionMessage[]): Promise<SavedSubagent[]> {
  if (!messages.some(startsSubagent)) return [];
  const [ids, transcript] = await Promise.all([listSubagents(sessionId), transcriptPath(sessionId)]);
  if (!transcript) return [];
  const folder = join(transcript.replace(/\.jsonl$/, ""), "subagents");
  const read = await Promise.all(
    ids.map(async (id) => {
      const messages = await getSubagentMessages(sessionId, id).catch(() => []);
      const about = await readFile(join(folder, `agent-${id}.meta.json`), "utf8").catch(() => "{}");
      return describe(id, messages, about);
    }),
  );
  return read.filter((subagent) => subagent !== null);
}

export function describe(taskId: string, messages: SessionMessage[], about: string): SavedSubagent | null {
  const { toolUseId, finished } = parse(about);
  const toolId = typeof toolUseId === "string" ? toolUseId : messages[0]?.parent_tool_use_id;
  if (!toolId) return null;
  const times = messages
    .map((message) => Date.parse(String((message as { timestamp?: unknown }).timestamp)))
    .filter((time) => !Number.isNaN(time));
  return {
    taskId,
    toolId,
    messages,
    finished: finished !== false,
    ...(times.length > 1 && { ms: Math.max(...times) - Math.min(...times) }),
  };
}

function parse(about: string): { toolUseId?: unknown; finished?: unknown } {
  try {
    return (JSON.parse(about) as object | null) ?? {};
  } catch {
    return {};
  }
}
