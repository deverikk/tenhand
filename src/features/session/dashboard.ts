import { lastStep } from "./hookRuns";
import { permissionPreview, permissionTitle } from "./permissions";
import { isQuestion, questionsOf } from "./questions";
import type { SessionRun } from "./runs";
import { failureText } from "./setup";
import { toolLabel } from "./tools";
import { waitNote } from "./waits";

export type Board = "needs" | "running" | "stopped" | "review";

const MINUTE = 60_000;

export function boardOf(run: SessionRun | undefined, hasChanges: boolean): Board | null {
  if (!run) return null;
  if (run.permissions.length || run.setup?.status === "failed") return "needs";
  const status = run.turns.at(-1)?.status;
  if (status === "running") return "running";
  if (status === "failed") return "stopped";
  if (status === "done" && hasChanges) return "review";
  return null;
}

const VERBS: Record<string, string> = {
  Read: "Reading",
  Write: "Writing",
  Edit: "Editing",
  MultiEdit: "Editing",
  NotebookEdit: "Editing",
  Bash: "Running",
  PowerShell: "Running",
  Grep: "Searching",
  Glob: "Looking for",
  WebFetch: "Reading",
  WebSearch: "Searching the web for",
  Task: "Delegating",
  Agent: "Delegating",
};

export function activity(run: SessionRun): { verb: string; detail: string } {
  if (run.setup?.status === "running") return { verb: "Getting the worktree ready", detail: "" };
  const turn = run.turns.at(-1);
  if (!turn) return { verb: "Starting", detail: "" };
  if (run.wait) return { verb: waitNote(run.wait)!, detail: "" };
  if (turn.streaming) return { verb: "Writing a reply", detail: "" };
  const item = lastStep(turn.items);
  if (item?.kind === "tool" && item.status === "running") {
    return { verb: VERBS[item.name] ?? `Using ${toolLabel(item.name)}`, detail: item.summary };
  }
  if (item?.kind === "thinking" && item.live) return { verb: "Thinking", detail: "" };
  return { verb: "Working", detail: "" };
}

export function askOf(run: SessionRun, cwd: string): { label: string; preview: string; approvable: boolean } | null {
  const request = run.permissions[0];
  if (request && isQuestion(request)) {
    return { label: "Has a question", preview: questionsOf(request.input)[0].question, approvable: false };
  }
  if (request) {
    const title = permissionTitle(request, cwd).replace(/^Claude /, "");
    return {
      label: title.charAt(0).toUpperCase() + title.slice(1),
      preview: permissionPreview(request)?.text.split("\n")[0] ?? "",
      // A script or a website is only allowed where all of it can be read.
      approvable: !request.preview,
    };
  }
  if (run.setup?.status === "failed")
    return { label: "Setup failed", preview: failureText(run.setup), approvable: false };
  return null;
}

export function shortDuration(ms: number): string {
  if (ms < MINUTE) return "<1 min";
  if (ms < 60 * MINUTE) return `${Math.floor(ms / MINUTE)} min`;
  return `${Math.floor(ms / (60 * MINUTE))} h`;
}

export function boardSummary(counts: Record<Board, number>): string {
  const parts = [
    counts.running && `${counts.running} running`,
    counts.needs && `${counts.needs} ${counts.needs === 1 ? "needs" : "need"} you`,
    counts.stopped && `${counts.stopped} stopped`,
    counts.review && `${counts.review} ready to review`,
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : "Nothing running";
}
