import type { PermissionRequest, SDKMessage } from "../session/protocol";
import { type SessionSummary, sessionTitle } from "../session/history";
import { baseName, comparablePath, projectFolder } from "../session/paths";
import { permissionKind, permissionTitle } from "../session/permissions";
import { isQuestion, questionsOf } from "../session/questions";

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
}

export const newRun = (): Run => ({ changed: new Set(), reply: "" });

export function track(run: Run, message: SDKMessage) {
  if (message.type === "assistant") {
    for (const block of message.message.content) {
      if (block.type !== "tool_use" || !FILE_TOOLS.has(block.name)) continue;
      const input = block.input as Record<string, unknown>;
      const path = input.file_path ?? input.notebook_path;
      if (typeof path === "string" && path) run.changed.add(comparablePath(path));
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
  const detail = files ? `${files} ${files === 1 ? "file" : "files"} changed` : firstLine(run.reply);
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

export interface PermissionToastText extends ToastText {
  approvable: boolean;
}

export function permissionToast(session: Session, request: PermissionRequest): PermissionToastText {
  if (isQuestion(request)) {
    return {
      title: "Claude has a question",
      body: join(sessionTitle(session), firstLine(questionsOf(request.input)[0].question)),
      urgent: true,
      approvable: false,
    };
  }
  const input = request.input.command;
  const command = permissionKind(request.toolName) === "command" && typeof input === "string" && input.trim();
  return {
    title: `${sessionTitle(session)} needs your OK`,
    body: join(place(session), command ? `Run ${firstLine(command)}` : permissionTitle(request, session.folder ?? "")),
    urgent: true,
    approvable: command ? firstLine(command) === command : false,
  };
}

export type ToastPlace = "none" | "app" | "windows";

export function toastPlace(sessionId: string, focused: boolean, viewing: string | null): ToastPlace {
  if (!focused) return "windows";
  return viewing === sessionId ? "none" : "app";
}
