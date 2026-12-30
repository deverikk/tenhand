import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";
import { getSessionMessages, type SessionMessage } from "@anthropic-ai/claude-agent-sdk";
import { withAttachments } from "./attachments.ts";
import { withEvents } from "./hooks.ts";
import { transcriptPath } from "./inspect.ts";
import { asTyped } from "./prompts.ts";
import type { HistoryMessage } from "./protocol.ts";

interface Entry {
  type?: unknown;
  subtype?: unknown;
  uuid?: unknown;
  parentUuid?: unknown;
  logicalParentUuid?: unknown;
  timestamp?: unknown;
  isSidechain?: unknown;
  isMeta?: unknown;
  isCompactSummary?: unknown;
  message?: { id?: unknown; content?: unknown };
  attachment?: { type?: unknown; prompt?: unknown; source_uuid?: unknown; commandMode?: unknown };
  compactMetadata?: {
    trigger?: unknown;
    preTokens?: unknown;
    postTokens?: unknown;
    durationMs?: unknown;
    preservedSegment?: { anchorUuid?: unknown };
  };
}

/**
 * A session's messages, including those from before it was compacted. The SDK starts at the last
 * compaction, so what came earlier is read from the transcript.
 */
export async function sessionHistory(sessionId: string, cwd: string): Promise<HistoryMessage[]> {
  return (await conversationOf(sessionId, cwd)).map((message) => withAttachments(asTyped(message)));
}

async function savedMessages(sessionId: string, cwd: string): Promise<SessionMessage[]> {
  const messages = await getSessionMessages(sessionId, { dir: cwd, includeSystemMessages: true });
  if (messages.length) return messages;
  // A project that was renamed or moved keeps its transcripts under another folder.
  return getSessionMessages(sessionId, { includeSystemMessages: true });
}

async function conversationOf(sessionId: string, cwd: string): Promise<HistoryMessage[]> {
  const messages = await savedMessages(sessionId, cwd);
  const conversation = messages.filter((message) => message.type !== "system");
  const compacted = conversation.length < messages.length;
  const path = conversation.length ? await transcriptPath(sessionId) : null;
  const every = compacted || mayHoldMidTurn(conversation);
  const entries = path ? await readEntries(path, every).catch(() => []) : [];
  const all = (compacted && withEarlier(sessionId, messages, entries)) || conversation;
  return withEvents(every ? markMidTurn(all, entries) : all, entries.filter(isEvent));
}

const hasToolResult = (message: SessionMessage) =>
  message.type === "user" && isToolResult({ type: "user", message: message.message as Entry["message"] });

/** The SDK returns such a message like any other, but only ever after a tool result. */
export const mayHoldMidTurn = (messages: SessionMessage[]) =>
  messages.some(
    (message, index) =>
      index > 0 && message.type === "user" && !hasToolResult(message) && hasToolResult(messages[index - 1]),
  );

const isMidTurn = ({ type, attachment }: Entry) =>
  type === "attachment" && attachment?.type === "queued_command" && attachment.commandMode === "prompt";

const midTurnId = ({ uuid, attachment }: Entry) => attachment?.source_uuid ?? uuid;

export function markMidTurn(messages: SessionMessage[], entries: Entry[]): HistoryMessage[] {
  const read = new Set(entries.filter(isMidTurn).map(midTurnId));
  return messages.map((message) => (read.has(message.uuid) ? { ...message, midTurn: true } : message));
}

const MARKS = ['"type":"attachment"', '"subtype":"informational"'].map((mark) => Buffer.from(mark));
const NEW_LINE = 10;
const READ_BYTES = 1024 * 1024;
const isEvent = ({ type, subtype }: Entry) =>
  type === "attachment" || (type === "system" && subtype === "informational");

/** The lines of attachments and notices. Looking for them before they are text is much quicker in a long transcript. */
export async function* eventLines(chunks: AsyncIterable<Buffer>): AsyncGenerator<string> {
  let rest: Buffer[] = [];
  const found = function* (lines: Buffer) {
    const next = MARKS.map((mark) => lines.indexOf(mark));
    while (next.some((at) => at >= 0)) {
      const at = Math.min(...next.filter((place) => place >= 0));
      const end = lines.indexOf(NEW_LINE, at);
      const stop = end < 0 ? lines.length : end;
      yield lines.toString("utf8", lines.lastIndexOf(NEW_LINE, at) + 1, stop);
      MARKS.forEach((mark, index) => {
        if (next[index] >= 0 && next[index] < stop) next[index] = lines.indexOf(mark, stop);
      });
    }
  };
  for await (const chunk of chunks) {
    const end = chunk.lastIndexOf(NEW_LINE) + 1;
    if (!end) {
      rest.push(chunk);
      continue;
    }
    yield* found(Buffer.concat([...rest, chunk.subarray(0, end)]));
    rest = [chunk.subarray(end)];
  }
  yield* found(Buffer.concat(rest));
}

async function readEntries(path: string, every: boolean): Promise<Entry[]> {
  const entries: Entry[] = [];
  const lines = every
    ? createInterface({ input: createReadStream(path), crlfDelay: Infinity })
    : eventLines(createReadStream(path, { highWaterMark: READ_BYTES }));
  for await (const line of lines) {
    try {
      const entry = JSON.parse(line) as Entry | null;
      if (typeof entry?.uuid === "string") entries.push(entry);
    } catch {
      // A transcript that is being written can end mid-line.
    }
  }
  return entries;
}

export function withEarlier(sessionId: string, messages: SessionMessage[], entries: Entry[]): SessionMessage[] | null {
  const byId = new Map(entries.map((entry) => [entry.uuid, entry]));
  const isBoundary = (entry: Entry | undefined) => entry?.type === "system" && entry.subtype === "compact_boundary";
  const first = messages.find((message) => isBoundary(byId.get(message.uuid)));
  if (!first) return null;

  const chain = new Set<unknown>();
  let at = beforeBoundary(byId.get(first.uuid)!, byId, entries);
  while (at && !chain.has(at.uuid)) {
    chain.add(at.uuid);
    at = isBoundary(at) ? beforeBoundary(at, byId, entries) : byId.get(at.parentUuid ?? at.logicalParentUuid);
  }

  // Tool calls made in parallel branch off the chain, so their results are found by their parent.
  const replies = new Set<unknown>();
  for (const entry of entries) if (chain.has(entry.uuid) && entry.message?.id) replies.add(entry.message.id);
  const kept = new Set<unknown>(chain);
  const earlier: SessionMessage[] = [];
  for (const entry of entries) {
    if (entry.uuid === first.uuid) break;
    const sameReply = entry.type === "assistant" && replies.has(entry.message?.id);
    if (!kept.has(entry.uuid) && (sameReply || (isToolResult(entry) && kept.has(entry.parentUuid)))) {
      kept.add(entry.uuid);
    }
    if (!kept.has(entry.uuid) || entry.isSidechain || entry.isMeta) continue;
    const message = asMessage(sessionId, entry, entries);
    if (message) earlier.push(message);
  }

  const seen = new Set(earlier.map((message) => message.uuid));
  const rest = messages.flatMap((message) => {
    if (seen.has(message.uuid)) return [];
    const entry = byId.get(message.uuid);
    if (message.type !== "system") return entry?.isCompactSummary ? [] : [message];
    const boundary = entry && asMessage(sessionId, entry, entries);
    return boundary ? [boundary] : [];
  });
  return [...earlier, ...rest];
}

/** A boundary can name an entry that was never saved; the conversation then ends at the last message before it. */
function beforeBoundary(boundary: Entry, byId: Map<unknown, Entry>, entries: Entry[]): Entry | undefined {
  const named = byId.get(boundary.logicalParentUuid);
  if (named) return named;
  return entries
    .slice(0, entries.indexOf(boundary))
    .findLast(({ type, isSidechain }) => !isSidechain && (type === "user" || type === "assistant"));
}

/** A summary made ahead of time doesn't follow its boundary, which then names it. */
function summaryOf(boundary: Entry, entries: Entry[]): string | undefined {
  const named = boundary.compactMetadata?.preservedSegment?.anchorUuid;
  const isSummary = ({ isCompactSummary, uuid, parentUuid }: Entry) =>
    isCompactSummary && (uuid === named || parentUuid === boundary.uuid);
  const content = entries.find(isSummary)?.message?.content;
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return undefined;
  return content.map((block: { text?: unknown } | null) => block?.text ?? "").join("\n") || undefined;
}

const isToolResult = ({ type, message }: Entry) =>
  type === "user" &&
  Array.isArray(message?.content) &&
  message.content.some((block: unknown) => (block as { type?: unknown } | null)?.type === "tool_result");

function asMessage(sessionId: string, entry: Entry, entries: Entry[]): SessionMessage | null {
  const base = {
    uuid: entry.uuid as string,
    session_id: sessionId,
    parent_tool_use_id: null,
    parent_agent_id: null,
    ...(typeof entry.timestamp === "string" && { timestamp: entry.timestamp }),
  };
  if (entry.type === "system") {
    if (entry.subtype !== "compact_boundary") return null;
    const { trigger, preTokens, postTokens, durationMs } = entry.compactMetadata ?? {};
    const compacted = { trigger, pre_tokens: preTokens, post_tokens: postTokens, duration_ms: durationMs };
    const summary = summaryOf(entry, entries);
    return {
      ...base,
      type: "system",
      message: null,
      subtype: "compact_boundary",
      compact_metadata: compacted,
      ...(summary && { summary }),
      ...(typeof entry.timestamp === "string" && { at: Date.parse(entry.timestamp) }),
    } as SessionMessage;
  }
  if (isMidTurn(entry)) {
    const message = { role: "user", content: entry.attachment!.prompt };
    return { ...base, uuid: midTurnId(entry) as string, type: "user", message };
  }
  if ((entry.type !== "user" && entry.type !== "assistant") || entry.isCompactSummary) return null;
  return { ...base, type: entry.type, message: entry.message };
}
