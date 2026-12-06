import type { PermissionRequest } from "./protocol";
import { relativePath } from "./paths";
import { toolLabel } from "./tools";

export type PermissionKind = "command" | "file" | "web" | "other";

export interface PermissionPreview {
  text: string;
  language?: "json";
}

const text = (value: unknown) => (typeof value === "string" ? value : "");

const FILE_TOOLS = new Set(["Read", "Write", "Edit", "MultiEdit", "NotebookEdit"]);

export function permissionKind(toolName: string): PermissionKind {
  if (toolName === "Bash" || toolName === "PowerShell") return "command";
  if (FILE_TOOLS.has(toolName)) return "file";
  if (toolName === "WebFetch" || toolName === "WebSearch") return "web";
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
    default:
      return `Claude wants to use ${toolLabel(toolName)}`;
  }
}

// Claude Code's description often only repeats what the title already says, such as the file name.
export function permissionNote(request: PermissionRequest, title: string): string | undefined {
  const note = request.description || request.decisionReason;
  return note && !title.includes(note) ? note : undefined;
}

// File tools name the file in the title already.
export function permissionPreview(request: PermissionRequest): PermissionPreview | null {
  const { input, toolName } = request;
  switch (permissionKind(toolName)) {
    case "command":
      return text(input.command) ? { text: text(input.command) } : null;
    case "file":
      return null;
    case "web":
      return text(input.url) || text(input.query) ? { text: text(input.url) || text(input.query) } : null;
    default:
      return Object.keys(input).length ? { text: JSON.stringify(input, null, 2), language: "json" } : null;
  }
}
