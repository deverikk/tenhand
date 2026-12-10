import type { SDKMessage } from "../session/protocol";
import { type SessionSummary, sessionTitle } from "../session/history";
import { baseName, comparablePath, projectFolder } from "../session/paths";

const FILE_TOOLS = new Set(["Write", "Edit", "MultiEdit", "NotebookEdit"]);
const MAX_REPLY = 120;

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
  return line.length > MAX_REPLY ? `${line.slice(0, MAX_REPLY - 1).trimEnd()}…` : line;
}

export function finishedToast(session: Pick<SessionSummary, "title" | "folder">, run: Run) {
  const folder = projectFolder(session.folder);
  const files = run.changed.size;
  const detail = files ? `${files} ${files === 1 ? "file" : "files"} changed` : firstLine(run.reply);
  const body = [folder && baseName(folder), detail].filter(Boolean).join(" · ");
  return { title: `${sessionTitle(session)} finished`, body: body || "Claude is done." };
}
