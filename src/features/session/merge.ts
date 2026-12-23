export interface MergeCheck {
  branch: string;
  target: string;
  mainPath: string;
  commits: number;
  uncommitted: number;
  mainUncommitted: number;
  conflicts: string[];
}

export interface Merged {
  branch: string;
  target: string;
  mainPath: string;
  folder: string;
  folderRemoved: boolean;
  leftBehind: number;
  before: string;
  after: string;
}

export type CheckKind = "committed" | "mainClean" | "conflicts";

export interface CheckRow {
  kind: CheckKind;
  ok: boolean;
  /** Worth knowing, but doesn't stop the merge. */
  note?: boolean;
  label: string;
  detail?: string;
}

const files = (n: number) => `${n} ${n === 1 ? "file" : "files"}`;
const commits = (n: number) => `${n} ${n === 1 ? "commit" : "commits"}`;

const staysBehind = (n: number) => `${files(n)} ${n === 1 ? "stays" : "stay"} behind`;

function committedRow(check: MergeCheck): CheckRow {
  const { commits: count, uncommitted } = check;
  if (count && uncommitted) {
    return {
      kind: "committed",
      ok: true,
      note: true,
      label: staysBehind(uncommitted),
      detail: `Not committed, so only the ${commits(count)} here ${count === 1 ? "is" : "are"} merged`,
    };
  }
  if (count) return { kind: "committed", ok: true, label: "All changes committed", detail: commits(count) };
  return {
    kind: "committed",
    ok: false,
    label: uncommitted
      ? `${files(uncommitted)} ${uncommitted === 1 ? "isn't" : "aren't"} committed`
      : `No commits to merge into ${check.target}`,
  };
}

export function checkRows(check: MergeCheck): CheckRow[] {
  const committed = committedRow(check);
  const mainClean: CheckRow = check.mainUncommitted
    ? {
        kind: "mainClean",
        ok: false,
        label: `${check.target} has ${files(check.mainUncommitted)} not committed`,
        detail: "Commit or stash them first",
      }
    : { kind: "mainClean", ok: true, label: `${capitalize(check.target)} has no uncommitted changes` };
  const n = check.conflicts.length;
  const conflicts: CheckRow = n
    ? { kind: "conflicts", ok: false, label: `${files(n)} ${n === 1 ? "conflicts" : "conflict"} with ${check.target}` }
    : { kind: "conflicts", ok: true, label: "Merges without conflicts", detail: "checked just now" };
  return [committed, mainClean, conflicts];
}

export const canMerge = (check: MergeCheck) => checkRows(check).every((row) => row.ok);

export function mergedText(merged: Merged): string {
  const done = `Merged into ${merged.target}.`;
  if (merged.folderRemoved) return `${done} Folder removed, branch kept.`;
  if (merged.leftBehind) return `${done} ${staysBehind(merged.leftBehind)}, so the worktree is kept.`;
  return `${done} The worktree is kept, so its folder stays.`;
}

export function resolvePrompt(check: Pick<MergeCheck, "target" | "branch" | "conflicts">): string {
  return [
    `Merge ${check.target} into this branch (${check.branch}) and resolve the conflicts in:`,
    ...check.conflicts.map((file) => `- ${file}`),
    "",
    "Keep what both sides meant to do. Run the tests if the project has them, then commit the merge.",
  ].join("\n");
}

function capitalize(text: string) {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
