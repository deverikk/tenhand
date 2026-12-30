import { revealed } from "../../../sidecar/src/typedLine.ts";
import type { CommandLine, PermissionRequest, PermissionUpdate } from "./protocol";
import { baseName, relativePath } from "./paths";
import { planSteps, stepCount } from "./plan";
import { MESSAGE_SESSION, READ_TERMINAL, START_COMMAND, START_SESSIONS, toolLabel } from "./tools";

export type PermissionKind =
  "command" | "file" | "web" | "plan" | "terminal" | "start" | "sessions" | "message" | "other";

export interface PermissionPreview {
  text: string;
  language?: "json" | "bash" | "powershell" | "javascript";
}

const text = (value: unknown) => (typeof value === "string" ? value : "");

const FILE_TOOLS = new Set(["Read", "Write", "Edit", "MultiEdit", "NotebookEdit"]);

export function permissionKind(toolName: string): PermissionKind {
  if (toolName === "Bash" || toolName === "PowerShell") return "command";
  if (toolName === READ_TERMINAL) return "terminal";
  if (toolName === START_COMMAND) return "start";
  if (toolName === START_SESSIONS) return "sessions";
  if (toolName === MESSAGE_SESSION) return "message";
  if (FILE_TOOLS.has(toolName)) return "file";
  if (toolName === "WebFetch" || toolName === "WebSearch") return "web";
  if (toolName === "ExitPlanMode") return "plan";
  return "other";
}

export function permissionTitle(request: PermissionRequest, cwd: string): string {
  if (request.title) return request.title;
  const { input, toolName } = request;
  const path = relativePath(text(input.file_path) || text(input.notebook_path), cwd);
  switch (toolName) {
    case "Bash":
    case "PowerShell":
      return "Claude wants to run a command";
    case "Write":
      return `Claude wants to write ${path}`;
    case "Edit":
    case "MultiEdit":
    case "NotebookEdit":
      return `Claude wants to edit ${path}`;
    case "Read":
      return `Claude wants to read ${path}`;
    case "WebFetch":
      return "Claude wants to fetch a web page";
    case "WebSearch":
      return "Claude wants to search the web";
    case "ExitPlanMode":
      return "Claude has a plan";
    default:
      return `Claude wants to use ${toolLabel(toolName)}`;
  }
}

export function permissionNote(request: PermissionRequest, title: string): string | undefined {
  if (permissionKind(request.toolName) === "plan") {
    const steps = planSteps(planText(request)).length;
    return `${steps ? `${stepCount(steps)} · nothing` : "Nothing"} has been changed yet`;
  }
  const note = request.description || request.decisionReason;
  return note && !title.includes(note) ? note : undefined;
}

/** What Claude wants in a folder the session doesn't have, and what giving it means. */
export function folderAsk({ toolName, input }: PermissionRequest): string {
  const what = toolName === "Read" ? `read ${baseName(text(input.file_path))}` : "look for files there";
  return `Claude wants to ${what}. Adding the folder lets it read and change files there for the rest of this session.`;
}

export function permissionPreview(request: PermissionRequest): PermissionPreview | null {
  const { input, toolName } = request;
  if (request.preview === "site") return null;
  if (request.preview) {
    const script = request.preview === "script";
    return script ? { text: text(input.script), language: "javascript" } : { text: text(input.what) };
  }
  switch (permissionKind(toolName)) {
    case "command":
      return text(input.command)
        ? { text: text(input.command), language: toolName === "PowerShell" ? "powershell" : "bash" }
        : null;
    case "file":
    case "plan":
    case "terminal":
    case "start":
    case "sessions":
      return null;
    case "message":
      return { text: text(input.text) };
    case "web":
      return text(input.url) || text(input.query) ? { text: text(input.url) || text(input.query) } : null;
    default:
      return Object.keys(input).length ? { text: JSON.stringify(input, null, 2), language: "json" } : null;
  }
}

const lineOf = (value: unknown): CommandLine => {
  const { command, folder } = (value ?? {}) as Record<string, unknown>;
  return { command: revealed(text(command)), folder: revealed(text(folder)) };
};

/** The line a saved command would run, with what it was when the user last said yes to it. */
export function startAsk({ toolName, input }: PermissionRequest): { now: CommandLine; was: CommandLine | null } | null {
  if (permissionKind(toolName) !== "start") return null;
  return { now: lineOf(input), was: input.was ? lineOf(input.was) : null };
}

export const folderText = ({ folder }: CommandLine) => (folder ? `in ${folder}` : "in the session's folder");

export function planText(request: PermissionRequest): string {
  return permissionKind(request.toolName) === "plan" ? text(request.input.plan) : "";
}

export function alwaysAllowLabels(updates: PermissionUpdate[], cwd: string): string[] {
  return updates.flatMap((update) => {
    if (update.type === "addDirectories") return update.directories.map((dir) => `access to ${relativePath(dir, cwd)}`);
    if (update.type !== "addRules") return [];
    return update.rules.map((rule) => (rule.ruleContent ? `${rule.toolName}(${rule.ruleContent})` : rule.toolName));
  });
}
