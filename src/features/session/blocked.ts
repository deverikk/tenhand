import type { SDKMessage } from "./protocol";
import type { ToolCall } from "./ToolCard";

type Denied = Extract<SDKMessage, { subtype: "permission_denied" }>;

type Blocker = "auto" | "rule" | "mode" | "safety" | "other";

/** A step Claude Code refused by itself, without asking anyone. */
export interface Blocked {
  by: Blocker;
  reason: string;
}

const AUTO =
  /^Permission for this \w+ was denied by the Claude Code auto mode classifier\.(?: Reason: (?:\[([^\]]+)\])?([\s\S]*))?/;
const SAFETY = /^Permission for this \w+ was denied by a built-in Claude Code safety check/;
const MODE = /^Permission to use [\s\S]+? has been denied because Claude Code is running in don't ask mode/;
const OTHER = /^Permission to use \S+ denied by ([^:\n]+): ?([\s\S]*)/;
const RULE = /^Permission to use [\s\S]+? has been denied\./;
const ADVICE = /\s*(?:If you have other tasks|IMPORTANT:)[\s\S]*$/;

const plain = (text: string) => text.replace(ADVICE, "").trim().replace(/\.$/, "");

/** Works from what Claude read as the step's result, which a saved chat keeps too. */
export function readBlocked(result: string | undefined): Blocked | null {
  if (!result?.startsWith("Permission ")) return null;
  const auto = AUTO.exec(result);
  if (auto) {
    const label = auto[1]?.trim() ?? "";
    if (label === "Cannot be checked") return { by: "auto", reason: "It had no way to check this step" };
    const reason = label ? label.charAt(0) + label.slice(1).toLowerCase() : plain(auto[2] ?? "");
    return { by: "auto", reason };
  }
  if (SAFETY.test(result)) return { by: "safety", reason: "" };
  if (MODE.test(result)) return { by: "mode", reason: "" };
  const other = OTHER.exec(result);
  if (other) return { by: "other", reason: plain(other[2]) };
  return RULE.test(result) ? { by: "rule", reason: "" } : null;
}

const BLOCKERS: Record<string, Blocker> = { classifier: "auto", mode: "mode", rule: "rule", safetyCheck: "safety" };

export function blockedBy({ message, decision_reason: reason, decision_reason_type: type = "" }: Denied): Blocked {
  const said = readBlocked(message);
  return said ?? { by: BLOCKERS[type] ?? "other", reason: plain(reason ?? "") };
}

export const blockedOf = (tool: ToolCall): Blocked | null =>
  tool.status === "failed" ? (tool.blocked ?? readBlocked(tool.output)) : null;

const WHO: Record<Blocker, string> = {
  auto: "Auto mode blocked this",
  rule: "A permission rule blocked this",
  mode: "Blocked, because this session only runs what is already allowed",
  safety: "A safety check in Claude Code blocked this",
  other: "Claude Code blocked this",
};

export const blockedText = ({ by, reason }: Blocked) => (reason ? `${WHO[by]}: ${reason}` : WHO[by]);
