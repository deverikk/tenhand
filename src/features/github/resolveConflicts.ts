import { executeCommand } from "../../core";
import type { Worktree } from "./branchSession";
import { fixWithClaude } from "./fixWithClaude";
import { proposePrompt, resolvePrompt, type ConflictFile } from "./merge";

export function resolveWithClaude(resolve: {
  project: string;
  pull: { number: number; title: string; head: string };
  base: string;
  files: ConflictFile[];
}) {
  return fixWithClaude({
    project: resolve.project,
    branch: resolve.pull.head,
    number: resolve.pull.number,
    title: `Resolve conflicts on #${resolve.pull.number}`,
    message: resolvePrompt(resolve.pull, resolve.base, resolve.files),
  });
}

export function proposeWithClaude(propose: {
  project: string;
  pull: { number: number; title: string; head: string };
  base: string;
  files: string[];
}) {
  return fixWithClaude({
    project: propose.project,
    branch: propose.pull.head,
    number: propose.pull.number,
    title: `Resolve conflicts on #${propose.pull.number}`,
    message: proposePrompt(propose.pull, propose.base, propose.files),
  });
}

const samePath = (a: string, b: string) =>
  a.replaceAll("\\", "/").replace(/\/$/, "").toLowerCase() === b.replaceAll("\\", "/").replace(/\/$/, "").toLowerCase();

/** The worktree with the branch checked out, other than the main checkout. */
export async function worktreeOf(project: string, branch: string) {
  const worktrees = await executeCommand<Worktree[]>("project.listWorktrees", { repo: project }).catch(() => []);
  return (
    worktrees.find((tree) => tree.branch === branch && !tree.missing && !samePath(tree.path, project))?.path ?? null
  );
}
