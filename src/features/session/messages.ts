import type { ThinkingBlock } from "./Thinking";
import type { ToolCall } from "./ToolCard";
import { toolSummary } from "./tools";

export type TurnStatus = "running" | "done" | "failed" | "stopped";

export type TurnItem = { kind: "text"; text: string } | ToolCall | ThinkingBlock;

export interface Turn {
  id: string;
  prompt: string;
  items: TurnItem[];
  streaming: string;
  status: TurnStatus;
  detail: string;
}

export interface ContentBlock {
  type: string;
  text?: string;
  thinking?: string;
  id?: string;
  name?: string;
  input?: Record<string, unknown>;
  tool_use_id?: string;
  is_error?: boolean;
  content?: string | ContentBlock[];
}

export interface StreamEvent {
  type: string;
  content_block?: ContentBlock;
  delta?: { type: string; text?: string; thinking?: string };
}

export interface SdkMessage {
  type: string;
  subtype?: string;
  cwd?: string;
  parent_tool_use_id?: string | null;
  event?: StreamEvent;
  message?: { content?: ContentBlock[] | string };
  num_turns?: number;
  duration_ms?: number;
  errors?: string[];
}

export const newTurn = (prompt: string): Turn => ({
  id: crypto.randomUUID(),
  prompt,
  items: [],
  streaming: "",
  status: "running",
  detail: "",
});

const contentBlocks = (message: SdkMessage) => {
  const content = message.message?.content;
  return Array.isArray(content) ? content : [];
};

const resultText = (content: ContentBlock["content"]) =>
  typeof content === "string"
    ? content
    : (content ?? []).map((block) => (block.type === "text" ? (block.text ?? "") : `[${block.type}]`)).join("\n");

const findTool = (turn: Turn, id?: string) =>
  turn.items.find((item): item is ToolCall => item.kind === "tool" && item.id === id);

const liveThinking = (turn: Turn) => {
  const last = turn.items.at(-1);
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

const summary = ({ num_turns = 0, duration_ms = 0 }: SdkMessage) =>
  `${num_turns} ${num_turns === 1 ? "turn" : "turns"} · ${(duration_ms / 1000).toFixed(1)} s`;

function upsertTool(turn: Turn, { id = "", name = "", input }: ContentBlock, cwd: string) {
  const summary = toolSummary(name, input, cwd);
  const existing = findTool(turn, id);
  const hasInput = input && Object.keys(input).length > 0;
  if (!existing)
    turn.items.push({ kind: "tool", id, name, summary, status: "running", input: hasInput ? input : undefined });
  else if (hasInput) Object.assign(existing, { summary, input });
}

// Each finished text block arrives right after its deltas, so `streaming` holds only the current block.
function applyStreamEvent(turn: Turn, event: StreamEvent | undefined, cwd: string) {
  const block = event?.type === "content_block_start" ? event.content_block : undefined;
  if (block?.type === "text") turn.streaming = "";
  else if (block?.type === "tool_use") upsertTool(turn, block, cwd);
  else if (block?.type === "thinking") turn.items.push(thinkingBlock("", true));
  else if (event?.type === "content_block_delta" && event.delta?.type === "text_delta" && event.delta.text) {
    turn.streaming += event.delta.text;
  } else if (event?.type === "content_block_delta" && event.delta?.type === "thinking_delta" && event.delta.thinking) {
    const thinking = liveThinking(turn);
    if (thinking) thinking.text += event.delta.thinking;
  } else if (event?.type === "content_block_stop") {
    const thinking = liveThinking(turn);
    if (thinking) endThinking(thinking);
  }
}

function applyAssistant(turn: Turn, message: SdkMessage, cwd: string) {
  for (const block of contentBlocks(message)) {
    if (block.type === "text" && block.text) {
      turn.items.push({ kind: "text", text: block.text });
      turn.streaming = "";
    } else if (block.type === "tool_use") {
      upsertTool(turn, block, cwd);
    } else if (block.type === "thinking") {
      const last = turn.items.at(-1);
      if (last?.kind === "thinking") {
        if (last.live) endThinking(last);
        if (block.thinking) last.text = block.thinking;
      } else if (block.thinking) {
        turn.items.push(thinkingBlock(block.thinking, false));
      }
    }
  }
}

function applyToolResults(turn: Turn, message: SdkMessage) {
  for (const block of contentBlocks(message)) {
    const tool = block.type === "tool_result" ? findTool(turn, block.tool_use_id) : undefined;
    if (!tool) continue;
    tool.status = block.is_error ? "failed" : "done";
    tool.output = resultText(block.content);
  }
}

export function applyMessage(turn: Turn, message: SdkMessage, cwd: string) {
  if (message.type === "stream_event") applyStreamEvent(turn, message.event, cwd);
  else if (message.type === "assistant") applyAssistant(turn, message, cwd);
  else if (message.type === "user") applyToolResults(turn, message);
  else if (message.type === "result") {
    turn.detail = message.subtype === "success" ? summary(message) : (message.errors ?? []).join("; ");
  }
}

export function finishTurn(turn: Turn, status: TurnStatus, detail?: string) {
  if (turn.status !== "running") return;
  if (turn.streaming) turn.items.push({ kind: "text", text: turn.streaming });
  turn.streaming = "";
  for (const item of turn.items) {
    if (item.kind === "tool" && item.status === "running") item.status = status === "done" ? "done" : "failed";
    if (item.kind === "thinking" && item.live) endThinking(item);
  }
  turn.status = status;
  if (detail) turn.detail = detail;
  else if (status === "failed" && !turn.detail) turn.detail = "Failed";
}
