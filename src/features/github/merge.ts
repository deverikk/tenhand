import type { Job, PullChecks, Workflow } from "./checks";

export type Method = "squash" | "merge" | "rebase";

export interface Methods {
  merge: boolean;
  squash: boolean;
  rebase: boolean;
  autoMerge: boolean;
  deletesBranch: boolean;
  preferred: string;
}

export interface MergeState {
  id: string;
  state: "OPEN" | "CLOSED" | "MERGED";
  draft: boolean;
  /** Whether you may change it: its author, or someone who can write to the repository. */
  canEdit: boolean;
  mergeable: "MERGEABLE" | "CONFLICTING" | "UNKNOWN";
  status: string;
  reviewDecision: string | null;
  approvedBy: string[];
  changesRequestedBy: string[];
  waitingOn: string[];
  head: string;
  headOwner: string;
  headSha: string;
  base: string;
  sameRepo: boolean;
  behindBy: number | null;
  autoMerge: string | null;
  methods: Methods;
}

export interface CleanUp {
  removedWorktree: string | null;
  keptWorktree: string | null;
  deletedBranch: boolean;
  keptBranch: string | null;
}

export type Tone = "ok" | "wait" | "warn" | "bad";
export type Mark = "ok" | "bad" | "run" | "wait";
export type Primary =
  | "merge"
  | "autoMerge"
  | "cancelAutoMerge"
  | "fix"
  | "update"
  | "threads"
  | "resolve"
  | "reviewResolution"
  | "push"
  | "ready"
  | "none";

export interface Row {
  mark: Mark;
  text: string;
  detail?: string;
  /** Shown on hover, when the text is shortened. */
  tip?: string;
  mono?: boolean;
}

export interface ConflictFile {
  path: string;
  hunks: number;
  kind: string;
}

const CONFLICT_KIND: Record<string, string> = {
  "modify/delete": "deleted on one side",
  "rename/delete": "renamed and deleted",
  "rename/rename": "renamed both ways",
  "add/add": "added on both sides",
  "file/directory": "file and folder",
  binary: "binary file",
};

/** One row per file a dry-run merge stopped on. */
export function conflictRows(files: ConflictFile[]): Row[] {
  return files.map((file) => ({
    mark: "bad",
    text: file.path.split("/").pop() ?? file.path,
    tip: file.path,
    mono: true,
    detail: file.hunks
      ? plural(file.hunks, "conflict")
      : (CONFLICT_KIND[file.kind] ?? (file.kind && file.kind !== "contents" ? file.kind : "conflict")),
  }));
}

export interface Box {
  tone: Tone;
  title: string;
  rows: Row[];
  primary: Primary;
  canMerge: boolean;
  checking: boolean;
}

export const METHODS: Method[] = ["squash", "merge", "rebase"];

export const METHOD_LABEL: Record<Method, string> = {
  squash: "Squash and merge",
  merge: "Create a merge commit",
  rebase: "Rebase and merge",
};

const MERGEABLE = new Set(["CLEAN", "UNSTABLE", "HAS_HOOKS"]);

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const names = (people: string[]) =>
  people.length > 2
    ? `${people.slice(0, 2).join(", ")} and ${plural(people.length - 2, "other")}`
    : people.join(" and ");

const jobsOf = (checks: PullChecks) =>
  checks.workflows.flatMap((workflow) => workflow.jobs.map((job) => ({ workflow, job })));

/** The first failed job, preferring the ones the repo requires. */
export function firstFailed(checks: PullChecks | undefined): { workflow: Workflow; job: Job } | undefined {
  const failed = checks ? jobsOf(checks).filter(({ job }) => job.state === "failed") : [];
  return failed.find(({ job }) => job.required) ?? failed[0];
}

function checksRow(checks: PullChecks | undefined): Row | null {
  if (!checks) return null;
  const counted = jobsOf(checks).filter(({ job }) => job.state !== "skipped");
  if (!counted.length) return null;
  const failed = counted.filter(({ job }) => job.state === "failed");
  if (failed.length)
    return { mark: "bad", text: `${plural(failed.length, "check")} failed`, detail: failed[0].job.name };
  const pending = counted.filter(({ job }) => job.state === "running" || job.state === "queued");
  if (pending.length)
    return { mark: "run", text: `${counted.length - pending.length} of ${counted.length} checks done` };
  return { mark: "ok", text: counted.length === 1 ? "The check passed" : `All ${counted.length} checks passed` };
}

function rowsOf(state: MergeState, checks: PullChecks | undefined, openThreads: number): Row[] {
  const rows: Row[] = [];
  const ran = checksRow(checks);
  if (ran) rows.push(ran);
  if (state.mergeable === "CONFLICTING") rows.push({ mark: "bad", text: `Conflicts with ${state.base}` });
  else if (state.mergeable === "MERGEABLE") rows.push({ mark: "ok", text: `No conflicts with ${state.base}` });
  else rows.push({ mark: "run", text: "Checking for conflicts" });
  if (state.changesRequestedBy.length)
    rows.push({ mark: "bad", text: `Changes requested by ${names(state.changesRequestedBy)}` });
  if (openThreads) rows.push({ mark: "wait", text: plural(openThreads, "open review thread") });
  if (state.approvedBy.length) rows.push({ mark: "ok", text: `Approved by ${names(state.approvedBy)}` });
  if (state.waitingOn.length)
    rows.push({ mark: "wait", text: `Review from ${names(state.waitingOn)}`, detail: "waiting" });
  else if (state.reviewDecision === "REVIEW_REQUIRED" && !state.approvedBy.length)
    rows.push({ mark: "wait", text: "Needs an approving review" });
  if (state.behindBy) rows.push({ mark: "wait", text: `Behind ${state.base} by ${plural(state.behindBy, "commit")}` });
  else if (state.behindBy === 0) rows.push({ mark: "ok", text: `Up to date with ${state.base}` });
  return rows;
}

/** What stands between the pull request and its base, in one title and the one step that moves it on. */
export function boxOf(
  state: MergeState,
  checks: PullChecks | undefined,
  openThreads = 0,
  conflicts?: ConflictFile[],
  resolution?: Resolution | null,
): Box | null {
  if (state.state !== "OPEN") return null;
  if (state.mergeable === "CONFLICTING" && resolution?.files.length) return resolutionBox(state, resolution);
  const rows =
    state.mergeable === "CONFLICTING" && conflicts?.length
      ? conflictRows(conflicts)
      : rowsOf(state, checks, openThreads);
  const canMerge = !state.draft && state.mergeable === "MERGEABLE" && MERGEABLE.has(state.status);
  const box = (tone: Tone, title: string, primary: Primary = "none", checking = false): Box => ({
    tone,
    title,
    rows,
    primary,
    canMerge,
    checking,
  });
  const failed = rows.find((row) => row.mark === "bad" && row.detail);
  const running = rows.some((row) => row.mark === "run" && row.text.includes("checks done"));
  if (state.draft) return box("wait", "Reviewers aren't told yet", state.canEdit ? "ready" : "none");
  if (state.mergeable === "CONFLICTING")
    return box("bad", `Conflicts with ${state.base}`, conflicts?.length ? "resolve" : "none");
  if (failed) return box("bad", canMerge ? failed.text : "Can't merge yet", "fix");
  if (state.changesRequestedBy.length) return box("warn", "Changes requested", openThreads ? "threads" : "none");
  if (state.status === "BEHIND")
    return box(
      "warn",
      state.behindBy ? `Behind ${state.base} by ${plural(state.behindBy, "commit")}` : `Behind ${state.base}`,
      "update",
    );
  if (state.autoMerge) return box("wait", "Merges when ready", "cancelAutoMerge");
  if (running) return box("wait", "Waiting for checks", state.methods.autoMerge ? "autoMerge" : "none");
  if (state.mergeable === "UNKNOWN" || state.status === "UNKNOWN")
    return box("wait", "Checking whether it can merge", "none", true);
  if (state.status === "BLOCKED")
    return box(
      "wait",
      state.waitingOn.length || state.reviewDecision === "REVIEW_REQUIRED"
        ? "Waiting for review"
        : "Blocked by the repo's rules",
    );
  if (canMerge) return box("ok", "Ready to merge", "merge");
  return box("wait", "Can't merge yet");
}

/** Whether the box should look again soon: something on GitHub's side is still moving. */
export const isSettling = (box: Box | null) =>
  Boolean(box && (box.checking || box.primary === "cancelAutoMerge" || box.title === "Waiting for checks"));

/** Whether bringing the base in is worth offering: the branch is behind and it would go in cleanly. */
export const canUpdate = (state: MergeState) =>
  state.state === "OPEN" && state.mergeable !== "CONFLICTING" && (state.status === "BEHIND" || Boolean(state.behindBy));

export interface Pulled {
  path: string | null;
  moved: boolean;
  kept: string | null;
}

export interface Updated {
  base: string;
  rebase: boolean;
  pulled: Pulled | null;
  pullError?: string;
}

/** What updating the branch did on GitHub, and whether your copy followed. */
export function updatedLines(updated: Updated) {
  const title = updated.rebase ? `Rebased on ${updated.base}` : `Brought ${updated.base} in`;
  const { pulled } = updated;
  if (updated.pullError) return { title, detail: `Your copy wasn't updated: ${lowerFirst(updated.pullError)}` };
  if (pulled?.kept) return { title, detail: `Your copy wasn't updated: ${lowerFirst(pulled.kept)}` };
  if (pulled?.moved) return { title, detail: pulled.path ? "worktree updated" : "local branch updated" };
  return { title, detail: null };
}

export const allowedMethods = (methods: Methods) => METHODS.filter((method) => methods[method]);

/** Your last pick for this project, else what GitHub suggests, else the first the repo allows. */
export function pickMethod(methods: Methods, remembered: string | null): Method {
  const allowed = allowedMethods(methods);
  const known = (value: string | null) => allowed.find((method) => method === value);
  return known(remembered) ?? known(methods.preferred) ?? allowed[0] ?? "merge";
}

export function methodDetail(method: Method, commits: number, base: string) {
  if (method === "squash") return `One commit on ${base}`;
  if (method === "merge") return commits === 1 ? "Keeps the commit" : `Keeps all ${commits} commits`;
  return commits === 1 ? `Puts the commit on top of ${base}` : `Puts the ${commits} commits on top of ${base}`;
}

/** The commit title GitHub would suggest, which you can change before merging. */
export function commitTitle(method: Method, pull: { number: number; title: string }, state: MergeState) {
  if (method === "squash") return `${pull.title} (#${pull.number})`;
  if (method === "merge") return `Merge pull request #${pull.number} from ${state.headOwner}/${state.head}`;
  return "";
}

export interface Outcome {
  number: number;
  base: string;
  remote: "deleted" | "github" | "kept" | "fork";
  remoteError?: string;
  cleanUp: CleanUp | null;
  cleanUpError?: string;
}

const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

/** Says exactly what was removed, and what was kept and why. */
export function outcomeLines(outcome: Outcome) {
  const done: string[] = [];
  if (outcome.remote === "deleted" || outcome.remote === "github") done.push("branch deleted");
  if (outcome.cleanUp?.removedWorktree) done.push("worktree removed");
  if (outcome.cleanUp?.deletedBranch) done.push("local branch deleted");
  const kept: string[] = [];
  if (outcome.remoteError) kept.push(`Branch on GitHub kept: ${lowerFirst(outcome.remoteError)}`);
  if (outcome.cleanUp?.keptWorktree) kept.push(`Worktree kept: ${outcome.cleanUp.keptWorktree}`);
  else if (outcome.cleanUp?.keptBranch) kept.push(`Local branch kept: ${lowerFirst(outcome.cleanUp.keptBranch)}`);
  if (outcome.cleanUpError) kept.push(`Couldn't clean up here: ${outcome.cleanUpError}`);
  const summary = done.join(" · ");
  return {
    title: `Merged #${outcome.number} into ${outcome.base}`,
    done: summary ? summary.charAt(0).toUpperCase() + summary.slice(1) : null,
    kept,
  };
}

/** The merge box while the conflicts are being resolved in the worktree, before GitHub sees the result. */
function resolutionBox(state: MergeState, resolution: Resolution): Box {
  const left = resolution.files.filter((file) => !file.resolved).length;
  const rows: Row[] = resolution.files.map((file) => ({
    mark: file.resolved ? "ok" : "bad",
    text: file.path.split("/").pop() ?? file.path,
    tip: file.path,
    mono: true,
    detail: file.resolved ? "resolved" : file.hunks ? plural(file.hunks, "conflict") : "conflict",
  }));
  const done = !left && resolution.committed;
  if (!done)
    rows.push({
      mark: "wait",
      text: left ? `${plural(left, "file")} still conflicted` : "Resolved, not committed yet",
    });
  else rows.push({ mark: "wait", text: `Committed in the worktree · not pushed to ${state.head}` });
  return {
    tone: done ? "warn" : "wait",
    title: done ? "Resolved locally" : "Resolving conflicts",
    rows,
    primary: done ? "push" : "reviewResolution",
    canMerge: false,
    checking: false,
  };
}

export interface ResolvedFile extends ConflictFile {
  resolved: boolean;
}

/** A merge with conflicts in the pull request's worktree, still going or committed but not pushed. */
export interface Resolution {
  committed: boolean;
  tree: string;
  files: ResolvedFile[];
}

const conflictCount = (file: ConflictFile) =>
  file.hunks
    ? `${file.hunks} conflict${file.hunks === 1 ? "" : "s"}`
    : file.kind && file.kind !== "contents"
      ? file.kind
      : "conflict";

export function resolvePrompt(
  pull: { number: number; title: string; head: string },
  base: string,
  files: ConflictFile[],
) {
  const list = files.map((file) => `- \`${file.path}\` (${conflictCount(file)})`).join("\n");
  return [
    `Pull request #${pull.number} "${pull.title}" (branch \`${pull.head}\`) conflicts with \`${base}\`. Resolve it in this worktree:`,
    "",
    `1. Run \`git fetch origin ${base}\` and \`git merge origin/${base}\`.`,
    `2. Resolve the conflicts in:\n${list}`,
    `   Keep what both sides meant. Where they really clash, keep \`${base}\`'s behaviour and re-apply this branch's change on top. Tell me each place you had to make a judgement call.`,
    "3. Build and run the tests that cover these files.",
    "4. Commit the merge with git's default message. Don't push: I'll review the resolution in Tenhand first.",
  ].join("\n");
}

/** For a merge already stopped on conflicts in the worktree: Claude edits the files and leaves the rest to you. */
export function proposePrompt(pull: { number: number; title: string; head: string }, base: string, files: string[]) {
  return [
    `A merge of \`origin/${base}\` into \`${pull.head}\` (pull request #${pull.number} "${pull.title}") stopped on conflicts in this worktree. Propose a resolution:`,
    "",
    `1. Edit each of these files so no conflict markers are left:\n${files.map((file) => `- \`${file}\``).join("\n")}`,
    `   Keep what both sides meant. Where they really clash, keep \`${base}\`'s behaviour and re-apply this branch's change on top.`,
    "2. Only change the conflicted parts, so each one can be matched back to its conflict.",
    "3. Don't run `git add`, commit or push: I'll accept your resolution conflict by conflict in Tenhand.",
    "4. Tell me each place you had to make a judgement call.",
  ].join("\n");
}
