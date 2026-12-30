import type { TookOver, Turn, TurnItem } from "./messages";
import { loadSavedModels } from "./models";
import type { SDKMessage } from "./protocol";
import { modelName } from "./usage";

type Informational = Extract<SDKMessage, { subtype: "informational" }>;
type WritesLost = Extract<SDKMessage, { subtype: "session_writes_lost" }>;
type Declined = Extract<SDKMessage, { subtype: "model_refusal_fallback" | "model_refusal_no_fallback" }>;
export type Told = Informational | WritesLost | Declined;

/** Something Claude Code says itself, between what Claude says and does. */
export interface Note {
  kind: "note";
  id: string;
  /** `detail` only matters to someone who wants to see everything. */
  tone: "detail" | "notice" | "warning" | "failed";
  text: string;
  more?: string;
  /** Whose name the text starts with. */
  model?: string;
  toolId?: string;
}

const TOLD = new Set(["informational", "session_writes_lost", "model_refusal_fallback", "model_refusal_no_fallback"]);

export const isTold = (message: object): message is Told => "subtype" in message && TOLD.has(String(message.subtype));

const TONES = { info: "detail", notice: "notice", suggestion: "warning", warning: "warning" } as const;

function informed(message: Informational): Note {
  const { uuid, content, level, prevent_continuation: stopped, tool_use_id: toolId } = message;
  return {
    kind: "note",
    id: uuid,
    tone: stopped ? "warning" : (TONES[level] ?? "notice"),
    text: content.trim(),
    ...(toolId && { toolId }),
  };
}

function lost({ uuid, error_code: code, lost: what }: WritesLost): Note {
  const chat = what.includes("transcript");
  const full = code === "EDQUOT" ? "Your disk quota is used up." : "The disk is full.";
  const next = chat
    ? "Make some room: if you open this session again, its last messages may be missing."
    : "Make some room, then check your Claude Code settings.";
  return {
    kind: "note",
    id: uuid,
    tone: "failed",
    text: chat ? "Part of this chat wasn't saved" : "Some Claude Code settings weren't saved",
    more: `${full} ${next}`,
  };
}

/** A hook that stopped something already has a line with the same words. */
const saidByHook = (items: readonly TurnItem[], text: string) =>
  items.some((item) => item.kind === "hook" && item.result === "stopped" && !!item.text && text.includes(item.text));

export function applyTold(turn: Turn, message: Told) {
  if (message.subtype === "session_writes_lost") return void turn.items.push(lost(message));
  if (message.subtype === "informational") {
    const note = informed(message);
    if (!note.text || saidByHook(turn.items, note.text)) return;
    const at = note.toolId ? turn.items.findIndex((item) => item.kind === "note" && item.toolId === note.toolId) : -1;
    if (at >= 0) turn.items[at] = note;
    else turn.items.push(note);
    return;
  }
  const why = message.api_refusal_explanation?.trim();
  if (message.subtype === "model_refusal_fallback") {
    const { original_model: from, fallback_model: by, scope } = message;
    // What was being written has been taken back.
    if (scope !== "local") turn.streaming = "";
    turn.items.push({
      kind: "tookOver",
      from,
      by,
      declined: scope === "local" ? "aside" : "reply",
      ...(why && { why }),
    });
    return;
  }
  const advice = "Change your message or pick another model, then send it again.";
  turn.items.push({
    kind: "note",
    id: message.uuid,
    tone: "failed",
    text: "declined this",
    model: message.original_model,
    more: [why, advice].filter(Boolean).join(" "),
  });
}

export function tookOverText({ from, by, declined }: TookOver) {
  const names = loadSavedModels();
  const own = modelName(names, from).split(" ")[0];
  if (declined === "aside")
    return `${own} declined something asked on the side, so ${modelName(names, by)} answered it`;
  return `${own} ${declined ? "declined this" : "is busy"}, so ${modelName(names, by)} took over`;
}

export const noteText = ({ model, text }: Note) => (model ? `${modelName(loadSavedModels(), model)} ${text}` : text);
