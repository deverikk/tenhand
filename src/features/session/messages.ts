import type { Outcome } from "./history";
import { hookRun, lastStep, type HookRun } from "./hookRuns";
import { recalled, type Memory } from "./memories";
import type { Attachment, HistoryMessage, HookResponse, MemoryRecall, SDKMessage, SessionMessage } from "./protocol";
import type { ThinkingBlock } from "./Thinking";
import type { ToolCall } from "./ToolCard";
import type { Picture } from "./pictures";
import { readableSummary } from "./summary";
import { patchHunks } from "./toolFacts";
import { isSubagentTool, toolSummary } from "./tools";
import type { EditPatch } from "./turnFiles";
import { RESUME_PROMPT } from "./waits";

export type TurnStatus = "running" | "done" | "failed" | "stopped";

export interface Compacted {
  kind: "compacted";
  id: string;
  before: number;
  after: number | null;
  ms: number | null;
  at: number | null;
  /** What Claude works from since then, in Markdown. */
  summary?: string;
}

/** A message Claude read while it worked, at the point where it read it. */
export interface MidTurnPrompt {
  kind: "prompt";
  text: string;
  attachments?: Attachment[];
  at?: number;
}

/** The backup model goes on, because the session's own was too busy. */
export interface TookOver {
  kind: "tookOver";
  from: string;
  by: string;
}

export type TurnItem =
  { kind: "text"; text: string } | MidTurnPrompt | ToolCall | ThinkingBlock | Compacted | TookOver | HookRun;

export interface Turn {
  id: string;
  /** Empty when only attachments were sent. */
  prompt: string;
  attachments: Attachment[];
  items: TurnItem[];
  /** The memories Claude Code gave Claude for this message. */
  memories?: Memory[];
  streaming: string;
  status: TurnStatus;
  detail: string;
  startedAt: number;
  endedAt?: number;
  /** Left out for a saved message without a time. */
  sentAt?: number;
  /** When the last part of the reply came. */
  repliedAt?: number;
  /** The turn's last transcript entry, where a rewound conversation picks up again. */
  lastUuid?: string;
}

type CompactBoundary = Extract<SDKMessage, { subtype: "compact_boundary" }>;
type StreamEvent = Extract<SDKMessage, { type: "stream_event" }>["event"];
type AssistantMessage = Extract<SDKMessage, { type: "assistant" }>;
type UserMessage = Extract<SDKMessage, { type: "user" }>;
type ToolUse = { id: string; name: string; input: unknown };
type ToolResultContent = Extract<
  Exclude<UserMessage["message"]["content"], string>[number],
  { type: "tool_result" }
>["content"];

export const newTurn = (prompt: string, attachments: Attachment[] = [], sentAt: number | null = Date.now()): Turn => ({
  id: crypto.randomUUID(),
  prompt,
  attachments,
  items: [],
  streaming: "",
  status: "running",
  detail: "",
  startedAt: Date.now(),
  ...(sentAt !== null && { sentAt }),
});

type ToolResultBlock = Exclude<ToolResultContent, string | undefined>[number];

const pictureOf = (block: ToolResultBlock): Picture | null =>
  block.type === "image" && block.source?.type === "base64"
    ? { type: block.source.media_type, data: block.source.data }
    : null;

const blockText = (block: ToolResultBlock) => {
  if (block.type === "text") return block.text;
  return block.type === "tool_reference" ? block.tool_name : `[${block.type}]`;
};

const resultText = (content: ToolResultContent) =>
  typeof content === "string"
    ? content
    : (content ?? [])
        .filter((block) => !pictureOf(block))
        .map(blockText)
        .join("\n");

const resultPictures = (content: ToolResultContent) => {
  const pictures = typeof content === "string" ? [] : (content ?? []).flatMap((block) => pictureOf(block) ?? []);
  return pictures.length ? pictures : undefined;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const findTool = (turn: Turn, id: string) =>
  turn.items.find((item): item is ToolCall => item.kind === "tool" && item.id === id);

const liveThinking = (turn: Turn) => {
  const last = lastStep(turn.items);
  return last?.kind === "thinking" && last.live ? last : undefined;
};

const endThinking = (block: ThinkingBlock) => {
  block.live = false;
  block.seconds = Math.max(1, Math.round((Date.now() - block.startedAt) / 1000));
};

const thinkingBlock = (text: string, live: boolean): ThinkingBlock => ({
  kind: "thinking",
  id: crypto.randomUUID(),
  text,
  live,
  startedAt: Date.now(),
});

const summary = ({ num_turns, duration_ms }: { num_turns: number; duration_ms: number }) =>
  `${num_turns} ${num_turns === 1 ? "turn" : "turns"} · ${(duration_ms / 1000).toFixed(1)} s`;

function upsertTool(turn: Turn, { id, name, input: raw }: ToolUse, cwd: string) {
  const input = isRecord(raw) && Object.keys(raw).length > 0 ? raw : undefined;
  const summary = toolSummary(name, input, cwd);
  const existing = findTool(turn, id);
  if (!existing) {
    const agent = isSubagentTool(name) ? { agent: { work: newTurn("") } } : {};
    turn.items.push({ kind: "tool", id, name, summary, status: "running", input, ...agent });
  } else if (input) Object.assign(existing, { summary, input });
}

// Each finished text block arrives right after its deltas, so `streaming` holds only the current block.
function applyStreamEvent(turn: Turn, event: StreamEvent, cwd: string) {
  if (event.type === "content_block_start") {
    const block = event.content_block;
    if (block.type === "text") turn.streaming = "";
    else if (block.type === "tool_use") upsertTool(turn, block, cwd);
    else if (block.type === "thinking") turn.items.push(thinkingBlock("", true));
  } else if (event.type === "content_block_delta") {
    const { delta } = event;
    if (delta.type === "text_delta") turn.streaming += delta.text;
    else if (delta.type === "thinking_delta") {
      const thinking = liveThinking(turn);
      if (thinking) thinking.text += delta.thinking;
    }
  } else if (event.type === "content_block_stop") {
    const thinking = liveThinking(turn);
    if (thinking) endThinking(thinking);
  }
}

function applyAssistant(turn: Turn, message: AssistantMessage, cwd: string) {
  for (const block of message.message.content) {
    if (block.type === "text" && block.text) {
      turn.items.push({ kind: "text", text: block.text });
      turn.streaming = "";
    } else if (block.type === "tool_use") {
      upsertTool(turn, block, cwd);
    } else if (block.type === "thinking") {
      const last = lastStep(turn.items);
      if (last?.kind === "thinking") {
        if (last.live) endThinking(last);
        if (block.thinking) last.text = block.thinking;
      } else if (block.thinking) {
        turn.items.push(thinkingBlock(block.thinking, false));
      }
    }
  }
}

// Live tool results carry the edit's patch; saved transcripts don't.
function editPatch(result: unknown): EditPatch | undefined {
  if (!isRecord(result) || !Array.isArray(result.structuredPatch)) return undefined;
  let added = 0;
  let removed = 0;
  for (const hunk of result.structuredPatch) {
    for (const line of isRecord(hunk) && Array.isArray(hunk.lines) ? hunk.lines : []) {
      if (typeof line !== "string") continue;
      if (line.startsWith("+")) added++;
      else if (line.startsWith("-")) removed++;
    }
  }
  return { added, removed, created: result.type === "create" };
}

const INTERRUPTED = /^\[Request interrupted/;

/** The marker follows the results of the steps the interrupt cut off. */
function markStopped(turn: Turn) {
  for (const item of [...turn.items].reverse()) {
    if (item.kind === "hook") continue;
    if (item.kind !== "tool" || item.status !== "failed") return;
    item.status = "stopped";
  }
}

function applyToolResults(turn: Turn, message: UserMessage) {
  const { content } = message.message;
  if (typeof content === "string") return INTERRUPTED.test(content) ? markStopped(turn) : undefined;
  if (content.some((block) => block.type === "text" && INTERRUPTED.test(block.text))) markStopped(turn);
  const single = content.filter((block) => block.type === "tool_result").length === 1;
  for (const block of content) {
    if (block.type !== "tool_result") continue;
    const tool = findTool(turn, block.tool_use_id);
    if (!tool) continue;
    tool.status = block.is_error ? "failed" : "done";
    tool.output = resultText(block.content);
    const pictures = resultPictures(block.content);
    if (pictures) tool.pictures = pictures;
    if (block.is_error || !single) continue;
    tool.patch = editPatch(message.tool_use_result);
    if (tool.patch) tool.hunks = patchHunks((message.tool_use_result as { structuredPatch: unknown }).structuredPatch);
  }
}

/** Times the steps as their messages arrive; a saved transcript has no times to go by. */
function timeTools(turn: Turn) {
  const now = Date.now();
  for (const item of turn.items) {
    if (item.kind !== "tool") continue;
    if (item.status === "running") item.startedAt ??= now;
    else if (item.startedAt !== undefined) item.ms ??= now - item.startedAt;
  }
}

/** A step that waited for permission only starts once it has it. */
export function restartClock(turn: Turn, toolId: string) {
  const tool = findTool(turn, toolId);
  if (tool?.status === "running") tool.startedAt = Date.now();
}

export function readMidTurn(turn: Turn, text: string, attachments?: Attachment[], at: number | null = Date.now()) {
  if (turn.streaming) turn.items.push({ kind: "text", text: turn.streaming });
  turn.streaming = "";
  turn.items.push({ kind: "prompt", text, ...(at !== null && { at }), ...(attachments?.length && { attachments }) });
}

const compacted = ({ compact_metadata: made, uuid }: CompactBoundary, at: number | null): Compacted => ({
  kind: "compacted",
  id: uuid,
  before: made.pre_tokens,
  after: made.post_tokens ?? null,
  ms: made.duration_ms ?? null,
  at,
});

const isEvent = (message: object): message is HookResponse | MemoryRecall =>
  "subtype" in message && (message.subtype === "hook_response" || message.subtype === "memory_recall");

function applyEvent(turn: Turn, event: HookResponse | MemoryRecall) {
  if (event.subtype === "hook_response") return void turn.items.push(hookRun(event));
  const known = new Set(turn.memories?.map(({ path }) => path));
  const found = event.memories.flatMap(({ path, scope }) => (known.has(path) ? [] : recalled(path, scope)));
  if (found.length) turn.memories = [...(turn.memories ?? []), ...found];
}

/** The message right after the conversation was shortened holds the summary. */
function keepSummary(turn: Turn, { message, isSynthetic }: UserMessage) {
  const last = lastStep(turn.items);
  if (last?.kind !== "compacted" || last.summary || !isSynthetic) return;
  const { content } = message;
  const text = typeof content === "string" ? content : content.map((b) => (b.type === "text" ? b.text : "")).join("\n");
  last.summary = readableSummary(text);
}

export function applyMessage(turn: Turn, message: SDKMessage, cwd: string) {
  if ((message.type === "assistant" || message.type === "user") && !message.parent_tool_use_id && message.uuid) {
    turn.lastUuid = message.uuid;
  }
  if (message.type === "stream_event") applyStreamEvent(turn, message.event, cwd);
  else if (message.type === "assistant") {
    applyAssistant(turn, message, cwd);
    if (!message.parent_tool_use_id) turn.repliedAt = Date.now();
    timeTools(turn);
  } else if (message.type === "user") {
    keepSummary(turn, message);
    applyToolResults(turn, message);
    timeTools(turn);
  } else if (message.type === "system" && message.subtype === "compact_boundary") {
    turn.items.push(compacted(message, Date.now()));
  } else if (message.type === "system" && isEvent(message)) {
    applyEvent(turn, message);
  } else if (message.type === "result") {
    turn.detail = message.subtype === "success" ? summary(message) : message.errors.join("; ");
  }
}

/** Like `applyMessage`, for a message from long ago: nothing in it says how long its steps took. */
export function applySaved(turn: Turn, entry: SessionMessage, cwd: string) {
  if (entry.type === "assistant") applyAssistant(turn, entry as AssistantMessage, cwd);
  else if (entry.type === "user") applyToolResults(turn, entry as UserMessage);
}

// Claude Code also writes user messages it made itself: command output, interrupt markers, reports.
const INJECTED = /^(<[a-z-]+>|\[Request interrupted)/;

const timeOf = (entry: SessionMessage) => {
  const at = Date.parse((entry as HistoryMessage).timestamp ?? "");
  return Number.isNaN(at) ? null : at;
};

const attachmentsOf = (entry: SessionMessage) => (entry as HistoryMessage).attachments;

function promptOf(entry: SessionMessage): string | null {
  if (entry.type !== "user") return null;
  const { origin } = entry as { origin?: { kind?: string } };
  if (origin && origin.kind !== "human") return null;
  const { content } = entry.message as UserMessage["message"];
  if (typeof content !== "string" && content.some((block) => block.type === "tool_result")) return null;
  const text = (
    typeof content === "string" ? content : content.map((block) => (block.type === "text" ? block.text : "")).join("\n")
  ).trim();
  if (!text) return attachmentsOf(entry)?.length ? "" : null;
  return INJECTED.test(text) ? null : text;
}

const isSynthetic = (entry: SessionMessage) =>
  entry.type === "assistant" && (entry.message as { model?: string } | null)?.model === "<synthetic>";

/** `until` is a rewind point: the conversation continues from that entry, so later ones are left out. */
export function turnsFromHistory(
  history: SessionMessage[],
  cwd: string,
  outcome: Outcome | null,
  until?: string | null,
): Turn[] {
  const turns: Turn[] = [];
  for (const [index, entry] of history.entries()) {
    if (entry.parent_tool_use_id) continue;
    if (entry.type === "system" && isEvent(entry)) {
      const latest = turns.at(-1);
      if (latest) applyEvent(latest, entry);
      continue;
    }
    const resumes = turns.length > 0 && promptOf(entry) === RESUME_PROMPT;
    // The error that stopped the turn before it was resumed is no longer news.
    const next = history[index + 1];
    if (isSynthetic(entry) && next && promptOf(next) === RESUME_PROMPT) continue;
    const prompt = resumes ? null : promptOf(entry);
    const last = turns.at(-1);
    if (prompt !== null && last && (entry as HistoryMessage).midTurn) {
      readMidTurn(last, prompt, attachmentsOf(entry), timeOf(entry));
      continue;
    }
    if (prompt !== null) turns.push(newTurn(prompt, attachmentsOf(entry), timeOf(entry)));
    // A reply is worth showing even when what it answers was left out.
    if (!turns.length && entry.type === "assistant") turns.push(newTurn("", [], null));
    const turn = turns.at(-1);
    if (!turn) continue;
    turn.lastUuid = entry.uuid;
    if (entry.type === "assistant") turn.repliedAt = timeOf(entry) ?? undefined;
    if (entry.type === "system") {
      const { at, summary } = entry as HistoryMessage;
      const made = compacted(entry as unknown as CompactBoundary, at ?? null);
      turn.items.push(summary ? { ...made, summary: readableSummary(summary) } : made);
    } else if (prompt === null) applySaved(turn, entry, cwd);
    if (entry.uuid === until) {
      outcome = null;
      break;
    }
  }
  turns.forEach((turn, index) => {
    const last = index === turns.length - 1;
    if (last && outcome === "stopped") finishTurn(turn, "stopped", "Stopped");
    else finishTurn(turn, last && outcome === "failed" ? "failed" : "done");
  });
  return turns;
}

export function finishTurn(turn: Turn, status: Exclude<TurnStatus, "running">, detail?: string) {
  if (turn.status !== "running") return;
  if (turn.streaming) turn.items.push({ kind: "text", text: turn.streaming });
  turn.streaming = "";
  for (const item of turn.items) {
    if (item.kind === "tool" && item.status === "running") item.status = status;
    if (item.kind === "thinking" && item.live) endThinking(item);
  }
  turn.status = status;
  turn.endedAt = Date.now();
  if (detail) turn.detail = detail;
  else if (status === "failed" && !turn.detail) turn.detail = "Failed";
}
