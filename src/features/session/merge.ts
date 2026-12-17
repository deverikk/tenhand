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
  before: string;
  after: string;
}

export type CheckKind = "committed" | "mainClean" | "conflicts";

export interface CheckRow {
  kind: CheckKind;
  ok: boolean;
  label: string;
  detail?: string;
}

const files = (n: number) => `${n} ${n === 1 ? "file" : "files"}`;
const commits = (n: number) => `${n} ${n === 1 ? "commit" : "commits"}`;

export function checkRows(check: MergeCheck): CheckRow[] {
  const committed: CheckRow =
    check.uncommitted > 0
      ? {
          kind: "committed",
          ok: false,
          label: `${files(check.uncommitted)} ${check.uncommitted === 1 ? "isn't" : "aren't"} committed`,
        }
      : check.commits === 0
        ? { kind: "committed", ok: false, label: `No commits to merge into ${check.target}` }
        : { kind: "committed", ok: true, label: "All changes committed", detail: commits(check.commits) };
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

export const mergedText = (merged: Merged) =>
  merged.folderRemoved
    ? `Merged into ${merged.target}. Folder removed, branch kept.`
    : `Merged into ${merged.target}. The worktree is kept, so its folder stays.`;

export function resolvePrompt(check: MergeCheck): string {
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
