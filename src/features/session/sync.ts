export interface SyncState {
  branch: string;
  /** "GitHub", or the remote's own name. */
  remote: string | null;
  /** Whether the remote has this branch. */
  pushed: boolean;
  toPush: number;
  toPull: number;
  /** The project's main branch, without its remote. None on that branch. */
  main: string | null;
  behindMain: number;
  /** Whether main already has everything on it. */
  empty: boolean;
  /** Whether a merged pull request has all of its commits. */
  merged: boolean;
}

export interface Brought {
  from: string;
  commits: number;
  before: string;
  after: string;
}

export type SyncError =
  | { kind: "behind" | "uncommitted" }
  | { kind: "protected" | "denied" | "unreachable" | "other"; text: string }
  | { kind: "conflicts"; from: string; files: string[] };

export type SyncStep = "push" | "pull" | "pullPush" | "update" | "look";

const commits = (n: number, word = "") => `${n} ${word}${n === 1 ? "commit" : "commits"}`;

const nothingToPush = (state: SyncState) => !state.pushed && state.empty;

/** Why pushing would do nothing useful, if so. */
export function noPushReason(state: SyncState): string | undefined {
  if (state.merged) return "This branch is already merged";
  if (nothingToPush(state)) return "This branch has no commits of its own";
  if (state.pushed && !state.toPush) return "Nothing to push";
}

export function standing(state: SyncState): string {
  if (!state.remote) return "";
  if (state.merged) return "Merged";
  if (nothingToPush(state)) return "Nothing to push";
  if (!state.pushed) return "Only on this computer";
  if (state.toPush && state.toPull) return `${state.toPush} to push, ${state.toPull} to pull`;
  if (state.toPush) return `${commits(state.toPush)} to push`;
  if (state.toPull) return `${commits(state.toPull, "new ")} on ${state.remote}`;
  return `Up to date with ${state.remote}`;
}

/** The one step that helps now, if any. */
export function nextStep(state: SyncState): SyncStep | null {
  if (!state.remote || state.merged || nothingToPush(state)) return null;
  if (!state.pushed || (state.toPush && !state.toPull)) return "push";
  if (state.toPull) return state.toPush ? "pullPush" : "pull";
  return null;
}

export const stepLabel: Record<SyncStep, string> = {
  push: "Push",
  pull: "Pull",
  pullPush: "Pull, then push",
  update: "Update",
  look: "Check again",
};

export const stepDoing: Record<SyncStep, string> = {
  push: "Pushing",
  pull: "Pulling",
  pullPush: "Pulling, then pushing",
  update: "Updating",
  look: "Checking",
};

export const updateLabel = (state: SyncState) =>
  `Update from ${state.main}${state.behindMain ? `, ${state.behindMain} behind` : ""}`;

export const broughtText = (brought: Brought) =>
  brought.commits
    ? { title: `Updated from ${brought.from}`, body: `${commits(brought.commits)} brought in` }
    : { title: `Nothing new in ${brought.from}`, body: "" };

export interface Trouble {
  title: string;
  body: string;
  /** What solves it. */
  fix?: "pullPush" | "review" | "ask" | "again";
  details?: string;
}

const isSyncError = (error: unknown): error is SyncError =>
  typeof error === "object" && error !== null && typeof (error as SyncError).kind === "string";

export function troubleOf(thrown: unknown, step: SyncStep, state: SyncState): Trouble {
  const error: SyncError = isSyncError(thrown) ? thrown : { kind: "other", text: String(thrown) };
  const remote = state.remote ?? "the remote";
  switch (error.kind) {
    case "behind":
      return { title: "Someone pushed before you", body: "Bring in their commits first", fix: "pullPush" };
    case "uncommitted":
      return {
        title: "Some changes aren't committed",
        body: "Commit or discard them first, so nothing gets mixed up",
        fix: "review",
      };
    case "conflicts": {
      const names = error.files.slice(0, 3).join(", ");
      const more = error.files.length > 3 ? ` and ${error.files.length - 3} more` : "";
      return { title: `Clashes with ${error.from}`, body: `${names}${more}. Nothing was changed yet`, fix: "ask" };
    }
    case "protected":
      return {
        title: `${state.branch} is protected`,
        body: "It only takes changes through a pull request",
        details: error.text,
      };
    case "denied":
      return { title: `${remote} didn't let you in`, body: "Check which account git uses here", details: error.text };
    case "unreachable":
      return {
        title: `Can't reach ${remote}`,
        body: "Your commits are safe here",
        fix: "again",
        details: error.text,
      };
    default:
      return { title: `Couldn't ${step === "pullPush" ? "pull and push" : step}`, body: error.text };
  }
}
