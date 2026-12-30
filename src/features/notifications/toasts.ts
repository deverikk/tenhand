import type { PermissionRequest, SDKMessage } from "../session/protocol";
import { type SessionSummary, sessionTitle } from "../session/history";
import { baseName, comparablePath, projectFolder } from "../session/paths";
import { permissionKind, permissionTitle } from "../session/permissions";
import { answeredInput, isQuestion, newAnswer, questionsOf } from "../session/questions";
import { runsTests } from "./testRuns";

type Session = Pick<SessionSummary, "title" | "folder">;

// Urgent toasts stay up longer: they wait on you.
export interface ToastText {
  title: string;
  body: string;
  urgent: boolean;
}

const FILE_TOOLS = new Set(["Write", "Edit", "MultiEdit", "NotebookEdit"]);
const MAX_LINE = 120;

export interface Run {
  changed: Set<string>;
  reply: string;
  testing: string | null;
  tests: "pass" | "failed" | null;
}

export const newRun = (): Run => ({ changed: new Set(), reply: "", testing: null, tests: null });

export function track(run: Run, message: SDKMessage) {
  if (message.type === "assistant") {
    for (const block of message.message.content) {
      if (block.type !== "tool_use") continue;
      const input = block.input as Record<string, unknown>;
      const command = input.command;
      if (typeof command === "string" && !input.run_in_background && runsTests(command)) run.testing = block.id;
      if (!FILE_TOOLS.has(block.name)) continue;
      run.tests = null;
      const path = input.file_path ?? input.notebook_path;
      if (typeof path === "string" && path) run.changed.add(comparablePath(path));
    }
  } else if (message.type === "user" && Array.isArray(message.message.content)) {
    for (const block of message.message.content) {
      if (block.type === "tool_result" && block.tool_use_id === run.testing)
        run.tests = block.is_error ? "failed" : "pass";
    }
  } else if (message.type === "result" && message.subtype === "success") {
    run.reply = message.result;
  }
}

function firstLine(text: string) {
  const line =
    text
      .split("\n")
      .find((l) => l.trim())
      ?.trim() ?? "";
  return line.length > MAX_LINE ? `${line.slice(0, MAX_LINE - 1).trimEnd()}…` : line;
}

const place = (session: Session) => {
  const folder = projectFolder(session.folder);
  return folder ? baseName(folder) : "";
};

const join = (...parts: string[]) => parts.filter(Boolean).join(" · ");

export function finishedToast(session: Session, run: Run): ToastText {
  const files = run.changed.size;
  const detail = files
    ? join(`${files} ${files === 1 ? "file" : "files"} changed`, run.tests ? `tests ${run.tests}` : "")
    : firstLine(run.reply);
  return {
    title: `${sessionTitle(session)} finished`,
    body: join(place(session), detail) || "Claude is done.",
    urgent: false,
  };
}

export function failedToast(session: Session, error?: string): ToastText {
  return {
    title: `${sessionTitle(session)} failed`,
    body: join(place(session), error ? firstLine(error) : "") || "The run stopped with an error.",
    urgent: true,
  };
}

/** What Claude asked to tell the user, if the message has any of that. */
export const toldByClaude = (message: SDKMessage): string[] =>
  message.type !== "assistant"
    ? []
    : message.message.content.flatMap((block) => {
        if (block.type !== "tool_use" || block.name !== "PushNotification") return [];
        const { message: said } = block.input as { message?: unknown };
        return typeof said === "string" && said.trim() ? [said.trim()] : [];
      });

export function toldToast(session: Session, said: string): ToastText {
  return { title: said.replace(/\s+/g, " "), body: join(place(session), sessionTitle(session)), urgent: false };
}

export interface ToastReply {
  /** Shown as buttons; empty when they wouldn't fit. */
  options: string[];
}

export interface PermissionToastText extends ToastText {
  approvable: boolean;
  reply?: ToastReply;
}

const MAX_BUTTONS = 4;
const MAX_BUTTON = 18;

const commandOf = (request: PermissionRequest) => {
  const input = request.input.command;
  return permissionKind(request.toolName) === "command" && typeof input === "string" ? input.trim() : "";
};

function questionToast(session: Session, request: PermissionRequest): PermissionToastText {
  const questions = questionsOf(request.input);
  const [{ question, options, multiSelect }] = questions;
  const names = options.map((option) => option.name);
  const single = questions.length === 1;
  const fits = !multiSelect && names.length <= MAX_BUTTONS && names.every((name) => name.length <= MAX_BUTTON);
  const listed = single && !fits && names.length ? ` (${names.join(" / ")})` : "";
  return {
    title: "Claude has a question",
    body: join(sessionTitle(session), firstLine(question) + listed),
    urgent: true,
    approvable: false,
    reply: single ? { options: fits ? names : [] } : undefined,
  };
}

/** What Claude gets back for a reply given in a toast, or null when there is nothing to send. */
export function replyInput(request: PermissionRequest, option: number | null, text: string) {
  const questions = questionsOf(request.input);
  if (questions.length !== 1) return null;
  const own = text.trim();
  if (option === null ? !own : !questions[0].options[option]) return null;
  const answer = {
    ...newAnswer(questions[0]),
    picked: option === null ? [] : [option],
    own: option === null ? own : "",
  };
  return answeredInput(request.input, questions, [answer]);
}

export function permissionToast(session: Session, request: PermissionRequest): PermissionToastText {
  if (isQuestion(request)) return questionToast(session, request);
  const command = commandOf(request);
  return {
    title: `${sessionTitle(session)} needs your OK`,
    body: join(place(session), command ? `Run ${firstLine(command)}` : permissionTitle(request, session.folder ?? "")),
    urgent: true,
    approvable: command ? firstLine(command) === command : false,
  };
}

/** The same request again after `waited`, such as "10 min". */
export function reminderToast(session: Session, request: PermissionRequest, waited: string): PermissionToastText {
  const first = permissionToast(session, request);
  const command = commandOf(request);
  const asks = isQuestion(request)
    ? firstLine(questionsOf(request.input)[0].question)
    : command
      ? `Run ${firstLine(command)}`
      : permissionTitle(request, session.folder ?? "");
  return { ...first, title: `Still waiting · ${waited}`, body: `${sessionTitle(session)}\n${asks}` };
}

const MOST_NAMED = 3;

/** One reminder for several sessions, the longest wait first. */
export function groupReminder(sessions: { session: Session; waited: string }[]): ToastText {
  const named = sessions.slice(0, MOST_NAMED).map(({ session, waited }) => `${sessionTitle(session)} · ${waited}`);
  const more = sessions.length - named.length;
  return {
    title: `${sessions.length} sessions are waiting`,
    body: [...named, more ? `and ${more} more` : ""].filter(Boolean).join("\n"),
    urgent: true,
  };
}

export type ToastPlace = "none" | "app" | "windows";

export function toastPlace(sessionId: string, focused: boolean, viewing: string | null): ToastPlace {
  if (!focused) return "windows";
  return viewing === sessionId ? "none" : "app";
}
