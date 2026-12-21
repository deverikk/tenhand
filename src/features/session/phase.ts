import { permissionTitle } from "./permissions";
import type { SessionRun } from "./runs";

/** Where a session's latest turn stands, for views that summarise it, such as board cards. */
export type SessionPhase =
  | { kind: "starting" }
  | { kind: "running" }
  | { kind: "permission"; detail: string }
  | { kind: "setup-failed" }
  | { kind: "done" }
  | { kind: "failed"; detail: string }
  | { kind: "stopped" };

export function sessionPhase(run: SessionRun | undefined): SessionPhase | null {
  const last = run?.turns.at(-1);
  if (!run || !last) return null;
  if (run.permissions.length) return { kind: "permission", detail: permissionTitle(run.permissions[0], run.workingIn) };
  if (run.setup?.status === "failed") return { kind: "setup-failed" };
  if (last.status === "running")
    return run.setup?.status === "running" || !run.workingIn ? { kind: "starting" } : { kind: "running" };
  if (last.status === "failed") return { kind: "failed", detail: last.detail };
  return { kind: last.status };
}
