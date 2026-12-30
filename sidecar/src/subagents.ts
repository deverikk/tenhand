import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { getSubagentMessages, listSubagents, type SessionMessage } from "@anthropic-ai/claude-agent-sdk";
import { transcriptPath } from "./inspect.ts";
import type { SavedSubagent } from "./protocol.ts";

const HAS_SUBAGENT = new Set(["Agent", "Task"]);

/** The steps that started a subagent. */
const startsIn = (messages: SessionMessage[]): string[] =>
  messages.flatMap(({ type, message }) => {
    const content = (message as { content?: unknown } | null)?.content;
    if (type !== "assistant" || !Array.isArray(content)) return [];
    return content.flatMap((block: { type?: unknown; id?: unknown; name?: unknown } | null) =>
      block?.type === "tool_use" && HAS_SUBAGENT.has(String(block.name)) ? [String(block.id)] : [],
    );
  });

/** What the subagents started in these messages did, each kept by Claude Code in a transcript of its own. */
export async function savedSubagents(sessionId: string, messages: SessionMessage[]): Promise<SavedSubagent[]> {
  const started = new Set(startsIn(messages));
  if (!started.size) return [];
  const [ids, transcript] = await Promise.all([listSubagents(sessionId), transcriptPath(sessionId)]);
  if (!transcript) return [];
  const folder = join(transcript.replace(/\.jsonl$/, ""), "subagents");
  const known = await Promise.all(
    ids.map(async (id) => ({
      id,
      about: await readFile(join(folder, `agent-${id}.meta.json`), "utf8").catch(() => "{}"),
    })),
  );
  const read = ({ id, about }: Known) =>
    getSubagentMessages(sessionId, id)
      .catch(() => [])
      .then((messages) => describe(id, messages, about));
  return readFamilies(started, known, read);
}

interface Known {
  id: string;
  about: string;
}

/** Reads the subagents these steps started, and those they started themselves, but not the ones of other steps. */
export async function readFamilies(
  started: Set<string>,
  known: Known[],
  read: (one: Known) => Promise<SavedSubagent | null>,
): Promise<SavedSubagent[]> {
  const found: SavedSubagent[] = [];
  let left = known;
  while (left.length) {
    // An older one doesn't say which step started it before it is read.
    const next = left.filter(({ about }) => {
      const { toolUseId } = parse(about);
      return typeof toolUseId !== "string" || started.has(toolUseId);
    });
    if (!next.length) break;
    left = left.filter((one) => !next.includes(one));
    for (const subagent of await Promise.all(next.map(read))) {
      if (!subagent) continue;
      found.push(subagent);
      for (const id of startsIn(subagent.messages)) started.add(id);
    }
  }
  return found.filter(({ toolId }) => started.has(toolId));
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
