import type {
  SDKInformationalMessage as Informational,
  SDKHookResponseMessage as HookResponseMessage,
  SDKMessage,
  SessionMessage,
} from "@anthropic-ai/claude-agent-sdk";
import type { HistoryMessage, HookResponse, MemoryRecall } from "./protocol.ts";

const MOST = 10_000;
const cut = (text: unknown) => {
  const said = typeof text === "string" ? text : "";
  return said.length > MOST ? `${said.slice(0, MOST)}\n…` : said;
};

/** The app's own hooks run no command, so they end without a code. */
const isOwn = ({ hook_event, outcome, exit_code, stdout, stderr }: HookResponseMessage) =>
  (hook_event === "PostToolUse" || hook_event === "PreToolUse") &&
  outcome === "success" &&
  exit_code === undefined &&
  !stdout &&
  !stderr;

/** Turns Claude Code's reports about hooks into one per hook, with how long it took. */
export class HookReports {
  readonly #started = new Map<string, number>();

  /** The message to pass on, or null when it only says that a hook is still running. */
  pass(message: SDKMessage): SDKMessage | HookResponse | null {
    if (message.type !== "system") return message;
    if (message.subtype === "hook_progress") return null;
    if (message.subtype === "hook_started") {
      this.#started.set(message.hook_id, Date.now());
      return null;
    }
    if (message.subtype !== "hook_response") return message;
    const since = this.#started.get(message.hook_id);
    this.#started.delete(message.hook_id);
    if (isOwn(message)) return null;
    return {
      ...message,
      output: "",
      stdout: cut(message.stdout),
      stderr: cut(message.stderr),
      ...(since !== undefined && { ms: Date.now() - since }),
    };
  }
}

interface Attached {
  type?: unknown;
  hookName?: unknown;
  hookEvent?: unknown;
  hookKinds?: unknown;
  toolUseID?: unknown;
  stdout?: unknown;
  stderr?: unknown;
  exitCode?: unknown;
  durationMs?: unknown;
  content?: unknown;
  blockingError?: { blockingError?: unknown };
  memories?: unknown;
}

export interface EventEntry {
  uuid?: unknown;
  parentUuid?: unknown;
  timestamp?: unknown;
  isSidechain?: unknown;
  attachment?: unknown;
  subtype?: unknown;
  content?: unknown;
  level?: unknown;
  toolUseID?: unknown;
  preventContinuation?: unknown;
}

const NOT_BLOCKING = /^Failed with non-blocking status code: /;
const COMMAND = /^\[[\s\S]*?\]: /;
const REFUSED = /^(PreToolUse:\S+) hook error: (?:\[[\s\S]*?\]: )?([\s\S]*)$/;

const response = (id: string, name: string, event: string, fields: Partial<HookResponse>): HookResponse => ({
  type: "system",
  subtype: "hook_response",
  uuid: id as HookResponse["uuid"],
  session_id: "",
  hook_id: id,
  hook_name: name,
  hook_event: event,
  output: "",
  stdout: "",
  stderr: "",
  outcome: "success",
  ...fields,
});

function hookIn(uuid: string, saved: Attached): HookResponse | null {
  const { type, hookName, hookEvent } = saved;
  if (typeof hookName !== "string" || typeof hookEvent !== "string") return null;
  // Those of the app that ran the session, not the user's.
  if (Array.isArray(saved.hookKinds) && saved.hookKinds.every((kind) => String(kind).startsWith("Desktop")))
    return null;
  const made = (fields: Partial<HookResponse>) =>
    response(uuid, hookName, hookEvent, {
      ...(typeof saved.durationMs === "number" && { ms: saved.durationMs }),
      ...fields,
    });
  switch (type) {
    case "hook_success":
      return made({ stdout: cut(saved.stdout), stderr: cut(saved.stderr), exit_code: 0 });
    case "hook_additional_context": {
      const told = Array.isArray(saved.content) ? saved.content.join("\n") : saved.content;
      return made({ stdout: JSON.stringify({ hookSpecificOutput: { additionalContext: cut(told) } }), exit_code: 0 });
    }
    case "hook_non_blocking_error": {
      const stderr = cut(saved.stderr).replace(NOT_BLOCKING, "");
      return made({ stderr, stdout: cut(saved.stdout), exit_code: Number(saved.exitCode) || 1, outcome: "error" });
    }
    case "hook_blocking_error": {
      const stderr = cut(saved.blockingError?.blockingError).replace(COMMAND, "");
      return made({ stderr, exit_code: 2, outcome: "error" });
    }
    case "hook_cancelled":
      return made({ outcome: "cancelled" });
    default:
      return null;
  }
}

function recallIn(uuid: string, { type, memories }: Attached): MemoryRecall | null {
  if (type !== "relevant_memories" || !Array.isArray(memories)) return null;
  const found = memories.flatMap((memory: { path?: unknown; scope?: unknown } | null) =>
    typeof memory?.path === "string"
      ? [{ path: memory.path, scope: memory.scope === "team" ? ("team" as const) : ("personal" as const) }]
      : [],
  );
  return found.length
    ? {
        type: "system",
        subtype: "memory_recall",
        mode: "select",
        memories: found,
        uuid: uuid as MemoryRecall["uuid"],
        session_id: "",
      }
    : null;
}

function noticeIn({ uuid, subtype, content, level, toolUseID, preventContinuation }: EventEntry): Informational | null {
  if (subtype !== "informational" || typeof content !== "string") return null;
  return {
    type: "system",
    subtype,
    content,
    level: level as Informational["level"],
    ...(typeof toolUseID === "string" && { tool_use_id: toolUseID }),
    ...(preventContinuation === true && { prevent_continuation: true }),
    uuid: uuid as Informational["uuid"],
    session_id: "",
  };
}

const blocksOf = ({ message }: SessionMessage) => {
  const content = (message as { content?: unknown } | null)?.content;
  return Array.isArray(content) ? (content as Record<string, unknown>[]) : [];
};

const textOf = (content: unknown) =>
  typeof content === "string"
    ? content
    : Array.isArray(content)
      ? content.map((part: { text?: unknown } | null) => part?.text ?? "").join("\n")
      : "";

type SavedEvent = HookResponse | MemoryRecall | Informational;

/** Puts what hooks did, which memories were recalled and what Claude Code said back between the messages of a saved session. */
export function withEvents(messages: HistoryMessage[], entries: EventEntry[]): HistoryMessage[] {
  const places = new Map<unknown, number>();
  messages.forEach((message, index) => {
    places.set(message.uuid, index);
    for (const block of blocksOf(message)) if (block.type === "tool_use") places.set(block.id, index);
  });
  const parents = new Map(entries.map(({ uuid, parentUuid }) => [uuid, parentUuid]));
  const placeOf = ({ uuid, timestamp }: EventEntry, toolUseID: unknown) => {
    const step = places.get(toolUseID);
    if (step !== undefined) return step;
    const passed = new Set<unknown>();
    let at = uuid;
    while (parents.has(at) && !passed.has(at)) {
      passed.add(at);
      at = parents.get(at);
    }
    if (at) return places.get(at);
    const first = Date.parse(messages[0]?.timestamp ?? "");
    return Date.parse(String(timestamp)) <= first + STARTING_MS ? 0 : undefined;
  };

  const after = new Map<number, SavedEvent[]>();
  const add = (place: number | undefined, event: SavedEvent) => {
    if (place !== undefined) after.set(place, [...(after.get(place) ?? []), event]);
  };
  for (const message of messages) {
    for (const { type, is_error: failed, content, tool_use_id: tool } of blocksOf(message)) {
      const refused = type === "tool_result" && failed ? REFUSED.exec(textOf(content)) : null;
      const [, name, stderr] = refused ?? [];
      if (!name) continue;
      const fields = { stderr: cut(stderr), exit_code: 2, outcome: "error" as const };
      add(places.get(tool), response(`${String(tool)}/refused`, name, "PreToolUse", fields));
    }
  }
  for (const entry of entries) {
    if (entry.isSidechain || typeof entry.uuid !== "string") continue;
    const saved = (entry.attachment ?? {}) as Attached;
    const event = noticeIn(entry) ?? hookIn(entry.uuid, saved) ?? recallIn(entry.uuid, saved);
    if (event) add(placeOf(entry, saved.toolUseID ?? entry.toolUseID), event);
  }
  if (!after.size) return messages;
  return messages.flatMap((message, index) => [message, ...((after.get(index) ?? []) as unknown as HistoryMessage[])]);
}

// Hooks that run as a session starts are saved before its first message.
const STARTING_MS = 60_000;
