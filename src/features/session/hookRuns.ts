import type { HookResponse } from "./protocol";
import type { TurnItem } from "./messages";
import { toolLabel } from "./tools";

export interface HookRun {
  kind: "hook";
  id: string;
  /** Which moment it ran at, in words that follow "Hook". */
  when: string;
  /** `quiet` did its job without changing what Claude does. */
  result: "quiet" | "told" | "stopped" | "broken";
  outcome: string;
  /** What it wrote. */
  text: string;
  ms: number | null;
}

interface Answer {
  continue?: unknown;
  stopReason?: unknown;
  decision?: unknown;
  reason?: unknown;
  systemMessage?: unknown;
  hookSpecificOutput?: {
    permissionDecision?: unknown;
    permissionDecisionReason?: unknown;
    decision?: { behavior?: unknown; message?: unknown };
    additionalContext?: unknown;
    updatedInput?: unknown;
  };
}

const MOMENTS: Record<string, string> = {
  UserPromptSubmit: "on your message",
  SessionStart: "as the session started",
  SessionEnd: "as the session ended",
  Stop: "as Claude finished",
  SubagentStart: "as a subagent started",
  SubagentStop: "as a subagent finished",
  PreCompact: "before shortening the conversation",
  PostCompact: "after shortening the conversation",
  Notification: "on a notification",
};

function momentOf(event: string, name: string): string {
  const about = name.slice(event.length + 1);
  const step = about ? toolLabel(about) : "a step";
  if (event === "PreToolUse") return `before ${step}`;
  if (event === "PostToolUse") return `after ${step}`;
  if (event === "PostToolUseFailure") return `after ${step} failed`;
  if (event === "PermissionRequest") return `on a question about ${step}`;
  return MOMENTS[event] ?? `on ${event}`;
}

const STOPPED: Record<string, string> = {
  PreToolUse: "stopped the step",
  UserPromptSubmit: "stopped your message",
  Stop: "sent Claude back to work",
  SubagentStop: "sent the subagent back to work",
  PreCompact: "stopped the shortening",
  PermissionRequest: "said no",
};
/** Moments at which code 2 has no say. */
const NO_SAY = new Set(["SessionStart", "SessionEnd", "Notification", "SubagentStart", "PostCompact"]);
const READS_PLAIN = new Set(["SessionStart", "UserPromptSubmit"]);

const words = (value: unknown) => (typeof value === "string" ? value.trim() : "");

function answerIn(stdout: string): Answer | null {
  try {
    const answer: unknown = JSON.parse(stdout);
    return typeof answer === "object" && answer !== null ? (answer as Answer) : null;
  } catch {
    return null;
  }
}

type Told = Pick<HookRun, "result" | "outcome" | "text">;

function resultOf({ hook_event: event, stdout, stderr, exit_code: code, outcome }: HookResponse): Told {
  const written = [stderr.trim(), stdout.trim()].filter(Boolean).join("\n");
  // Anything it writes at these moments came too late to stop something.
  const blocked = (text: string): Told =>
    STOPPED[event]
      ? { result: "stopped", outcome: STOPPED[event], text }
      : { result: "told", outcome: "told Claude", text };

  if (outcome === "cancelled") return { result: "broken", outcome: "didn't finish", text: written };
  if (code === 2 && !NO_SAY.has(event)) return blocked(stderr.trim());
  if (outcome === "error") return { result: "broken", outcome: `failed with code ${code ?? "unknown"}`, text: written };

  const answer = answerIn(stdout);
  if (!answer) {
    const read = READS_PLAIN.has(event) && !!stdout.trim();
    return { result: read ? "told" : "quiet", outcome: read ? "told Claude" : "ran", text: written };
  }
  const special = answer.hookSpecificOutput;
  const permission = special?.permissionDecision ?? special?.decision?.behavior;
  const reason = words(special?.permissionDecisionReason) || words(special?.decision?.message) || words(answer.reason);
  if (answer.continue === false) {
    return { result: "stopped", outcome: "stopped Claude", text: words(answer.stopReason) || reason };
  }
  if (permission === "deny" || answer.decision === "block") return blocked(reason);
  const text = [words(answer.systemMessage), words(special?.additionalContext)].filter(Boolean).join("\n");
  if (permission === "allow") {
    return { result: "told", outcome: "allowed it without asking", text: [reason, text].filter(Boolean).join("\n") };
  }
  if (permission === "ask") return { result: "told", outcome: "had Claude ask you", text: reason || text };
  if (special?.updatedInput) return { result: "told", outcome: "changed the step", text };
  if (words(special?.additionalContext)) return { result: "told", outcome: "told Claude", text };
  return text ? { result: "told", outcome: "left a note", text } : { result: "quiet", outcome: "ran", text: "" };
}

export const hookRun = (response: HookResponse): HookRun => ({
  kind: "hook",
  id: response.uuid,
  when: momentOf(response.hook_event, response.hook_name),
  ms: response.ms ?? null,
  ...resultOf(response),
});

/** Hooks run alongside the steps, and notes stand between them, so neither counts as the step Claude is on. */
export const lastStep = (items: readonly TurnItem[]) =>
  items.filter((item) => item.kind !== "hook" && item.kind !== "note").at(-1);

export const parseShowingHooks = (raw: string | null): { all: boolean } => {
  try {
    return { all: JSON.parse(raw ?? "null")?.all === true };
  } catch {
    return { all: false };
  }
};
