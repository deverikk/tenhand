import { executeCommand } from "../../core";
import type { MenuAction } from "./SessionMenu";
import type { WorktreePlace } from "./SessionHeader";

const icon = (d: string) => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path d={d} />
  </svg>
);

export function worktreeActions(at: {
  sessionId: string;
  worktree: WorktreePlace;
  branch: string | null;
  title: string;
  onError(message: string): void;
  onContinue(from: { title: string; branch: string }): void;
}): MenuAction[] {
  const { worktree, branch } = at;
  const fail = (what: string) => (error: unknown) => at.onError(`Couldn't ${what}: ${String(error)}`);
  return [
    {
      label: "Review changes",
      icon: icon("M2.5 3.5h11v9h-11zM8 3.5v9"),
      run: () => void executeCommand("session.review", { sessionId: at.sessionId }).catch(fail("open the review")),
    },
    {
      label: "Open folder",
      icon: icon(
        "M2 4.5A1.5 1.5 0 0 1 3.5 3h2.6l1.5 1.5h4.9A1.5 1.5 0 0 1 14 6v5.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5z",
      ),
      run: () => void executeCommand("session.revealFolder", { path: worktree.path }).catch(fail("open the folder")),
    },
    {
      label: "Open terminal here",
      icon: icon("M2.5 3.5h11v9h-11zM5 7l2 1.5L5 10M8.5 10.5h2.5"),
      run: () => void executeCommand("project.openTerminal", { path: worktree.path }).catch(fail("open a terminal")),
    },
    {
      label: "Continue in a new worktree",
      icon: icon("M3 8h8M8.5 4.5 12 8l-3.5 3.5"),
      disabledReason: branch ? undefined : "Couldn't read this worktree's branch",
      run: () => branch && at.onContinue({ title: at.title, branch }),
    },
    {
      label: "Copy path",
      icon: icon("M5.5 5.5h7v7h-7zM3.5 10.5v-7h7"),
      run: () => void navigator.clipboard.writeText(worktree.path).catch(fail("copy the path")),
    },
  ];
}
