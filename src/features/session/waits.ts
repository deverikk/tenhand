import { resetText } from "../usage/limits";
import type { SDKMessage } from "./protocol";

type System<S extends string> = Extract<SDKMessage, { type: "system"; subtype: S }>;
type RetryMessage = System<"api_retry">;
type AssistantMessage = Extract<SDKMessage, { type: "assistant" }>;
type RateLimit = Extract<SDKMessage, { type: "rate_limit_event" }>["rate_limit_info"];

/** What a running session is waiting for, while it isn't working. */
export type Wait =
  | { kind: "retry"; reason: string; code: string; attempt: number; max: number; until: number }
  | { kind: "compacting"; since: number }
  | UsageWait;

/** Claude's plan limit is used up; the session goes on by itself once it resets. */
export interface UsageWait {
  kind: "limit";
  limit: string;
  until: number;
  /** The run has ended, so starting it again is up to the app. */
  ended: boolean;
  /** The limit has reset, but the board keeps its cards waiting. */
  held?: boolean;
}

export interface Failure {
  title: string;
  body: string;
  tooLong: boolean;
  signedOut?: boolean;
  cutOff?: CutOff;
}

/** What went away in the middle of a run: Claude's helper process, or Tenhand by a crash or by quitting. */
export type CutOff = "helper" | "crash" | "quit";

export const RESUME_PROMPT = "Continue from where you left off.";

const SHORTEST_SHOWN = 2000;
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const KEPT = "Changes so far are kept.";

/** The other model a limit leaves room for, when it covers only one. */
export const otherModel = (limit: string) =>
  limit === "seven_day_opus" ? "sonnet" : limit === "seven_day_sonnet" ? "opus" : null;

function retryReason({ error, error_status: status, no_response: silent }: RetryMessage): string {
  if (status === 529 || error === "overloaded") return "Claude is busy.";
  if (status === 429) return "Sending too fast. Slowing down.";
  if (status === 401 || status === 403) return "Claude didn't accept your sign-in.";
  if (silent) return "Claude isn't answering.";
  if (status === null) return "Can't reach Claude. Check your internet.";
  return "Something went wrong at Claude's end.";
}

export function retryWait(message: RetryMessage, now: number): Wait | null {
  const { usage_limit: usage } = message;
  if (usage) {
    return { kind: "limit", limit: usage.rate_limit_type ?? "", until: usage.resets_at * SECOND, ended: false };
  }
  if (message.retry_delay_ms < SHORTEST_SHOWN) return null;
  return {
    kind: "retry",
    reason: retryReason(message),
    code: message.error_status ? `Error ${message.error_status}` : "No answer from Claude",
    attempt: message.attempt,
    max: message.max_retries,
    until: now + message.retry_delay_ms,
  };
}

/** The limit that turned a request down, if it says when it resets. */
export function refusedBy(info: RateLimit): UsageWait | null {
  if (info.status !== "rejected" || !info.resetsAt || info.isUsingOverage) return null;
  return { kind: "limit", limit: info.rateLimitType ?? "", until: info.resetsAt * SECOND, ended: true };
}

const ACCOUNT: Partial<Record<NonNullable<AssistantMessage["error"]>, [string, string]>> = {
  authentication_failed: ["You're signed out of Claude", "Sign in to go on from here."],
  oauth_org_not_allowed: ["This account can't use Claude Code", "Sign in with another account, then try again."],
  account_on_hold: ["Your Claude account is on hold", "Check your account on claude.ai, then try again."],
  verification_required: ["Claude needs you to verify your account", "Do that on claude.ai, then try again."],
  billing_error: ["There's a problem with billing", "Check your Claude plan or credits, then try again."],
  model_not_found: ["This model isn't available to you", "Choose another model below, then try again."],
};

const WAS_RUNNING = "This session was still running. Its chat and changes are kept.";

const CUT_OFF: Record<CutOff, [string, string]> = {
  helper: ["Claude stopped working", `The helper process closed. ${KEPT}`],
  crash: ["Tenhand closed unexpectedly", WAS_RUNNING],
  quit: ["Tenhand was closed", WAS_RUNNING],
};

export function cutOffFailure(cutOff: CutOff): Failure {
  const [title, body] = CUT_OFF[cutOff];
  return { title, body, tooLong: false, cutOff };
}

export const isApiError = (message: AssistantMessage) =>
  (message as { is_api_error_message?: boolean }).is_api_error_message === true;

export function failureOf(message: AssistantMessage, tries: number, since: number | null, now: number): Failure {
  const text = message.message.content.map((block) => (block.type === "text" ? block.text : "")).join(" ");
  if (/^prompt is too long/i.test(text)) {
    return { title: "This conversation is too long to go on", body: KEPT, tooLong: true };
  }
  const account = message.error && ACCOUNT[message.error];
  if (account) {
    const signedOut = message.error === "authentication_failed";
    return { title: account[0], body: account[1], tooLong: false, signedOut };
  }
  if (message.error === "invalid_request")
    return { title: "Claude turned the request down", body: text, tooLong: false };
  const offline = (message as { api_error?: string }).api_error === "connection_failed";
  const tried = tries && since ? `Tried ${tries} times in ${duration(now - since)}. ` : "";
  return { title: offline ? "Can't reach Claude" : "Claude didn't answer", body: tried + KEPT, tooLong: false };
}

export function duration(ms: number): string {
  const seconds = Math.max(1, Math.ceil(ms / SECOND));
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.round(ms / MINUTE);
  if (minutes < 60) return `${minutes} min`;
  const [hours, rest] = [Math.floor(minutes / 60), minutes % 60];
  if (hours >= 48) return `${Math.round(hours / 24)} days`;
  return rest ? `${hours} h ${rest} min` : `${hours} h`;
}

export const stopwatch = (ms: number) => {
  const seconds = Math.max(0, Math.floor(ms / SECOND));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
};

/** The wait in a few words, for the sidebar and the board. */
export function waitNote(wait: Wait | null | undefined, now = Date.now()): string | null {
  if (!wait) return null;
  if (wait.kind === "retry") return "Trying again";
  if (wait.kind === "limit" && wait.held) return "Paused by you";
  return wait.kind === "limit" ? `Until ${resetText(wait.until, now)}` : "Making room";
}
