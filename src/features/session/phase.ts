import { permissionTitle } from "./permissions";
import { isQuestion, questionsOf } from "./questions";
import type { SessionRun } from "./runs";
import type { SetupFailure } from "./setup";
import { waitNote } from "./waits";

const SUBAGENT_TOOLS = new Set(["Task", "Agent"]);

/** Where a session's latest turn stands, for views that summarise it, such as board cards. */
export type SessionPhase =
  | { kind: "starting" }
  | { kind: "running"; note?: string }
  | { kind: "permission"; detail: string }
  | { kind: "question"; detail: string }
  | { kind: "plan"; requestId: string; input: Record<string, unknown>; plan: string }
  | { kind: "setup-failed"; how: SetupFailure }
  | { kind: "done" }
  | { kind: "failed"; detail: string }
  | { kind: "stopped" };

export function runningSubagents(run: SessionRun | undefined): number {
  const items = run?.turns.at(-1)?.items ?? [];
  return items.filter((item) => item.kind === "tool" && item.status === "running" && SUBAGENT_TOOLS.has(item.name))
    .length;
}

export function sessionPhase(run: SessionRun | undefined): SessionPhase | null {
  const last = run?.turns.at(-1);
  if (!run || !last) return null;
  const asking = run.permissions[0];
  if (asking?.toolName === "ExitPlanMode") {
    const plan = typeof asking.input.plan === "string" ? asking.input.plan : "";
    return { kind: "plan", requestId: asking.requestId, input: asking.input, plan };
  }
  if (asking && isQuestion(asking)) return { kind: "question", detail: questionsOf(asking.input)[0].question };
  if (run.permissions.length) return { kind: "permission", detail: permissionTitle(run.permissions[0], run.workingIn) };
  if (run.setup?.status === "failed") return { kind: "setup-failed", how: run.setup.how ?? "failed" };
  if (last.status === "running")
    return run.setup?.status === "running" || !run.workingIn
      ? { kind: "starting" }
      : { kind: "running", note: waitNote(run.wait) ?? undefined };
  if (last.status === "failed") return { kind: "failed", detail: run.failure?.title ?? last.detail };
  return { kind: last.status };
}
