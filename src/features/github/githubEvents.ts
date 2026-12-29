import type { Pull, PullList } from "./pulls";

export type GithubEvent =
  | "checksFailed"
  | "reviewRequested"
  | "changesRequested"
  | "newComment"
  | "readyToMerge"
  | "conflict"
  | "claudeReviewed";

export const GITHUB_EVENTS: GithubEvent[] = [
  "checksFailed",
  "reviewRequested",
  "changesRequested",
  "newComment",
  "readyToMerge",
  "conflict",
  "claudeReviewed",
];

export type PullTab = "conversation" | "files" | "checks";

/** Where opening a GitHub notification goes. */
export interface PullTarget {
  repo: string;
  number: number;
  tab: PullTab;
}

export interface GithubNotice {
  kind: GithubEvent;
  title: string;
  body: string;
  target: PullTarget;
}

/** What the notifications feature is told; `viewing` means that pull request is already on screen. */
export interface GithubNotification extends GithubNotice {
  viewing: boolean;
}

export const encodeTarget = (target: PullTarget) => JSON.stringify(target);

export function decodeTarget(raw: string | null | undefined): PullTarget | null {
  try {
    const parsed = JSON.parse(raw ?? "") as Partial<PullTarget>;
    if (typeof parsed.repo !== "string" || typeof parsed.number !== "number") return null;
    const tab = parsed.tab === "files" || parsed.tab === "checks" ? parsed.tab : "conversation";
    return { repo: parsed.repo, number: parsed.number, tab };
  } catch {
    return null;
  }
}

export function isReady(pull: Pull) {
  const checks = pull.checks;
  return (
    !pull.merged &&
    !pull.draft &&
    pull.mergeable === "MERGEABLE" &&
    pull.reviewDecision !== "CHANGES_REQUESTED" &&
    pull.reviewDecision !== "REVIEW_REQUIRED" &&
    (!checks || (checks.running === 0 && checks.failed === 0))
  );
}

const names = (people: string[]) =>
  people.length > 2 ? `${people.slice(0, -1).join(", ")} and ${people.at(-1)}` : people.join(" and ");

const label = (pull: Pull) => `#${pull.number} ${pull.title}`;

/** What happened between two reads of a repo's pull requests that you'd want to hear about. */
export function noticesBetween(repo: string, before: PullList, after: PullList): GithubNotice[] {
  const viewer = after.viewer;
  const earlier = new Map(before.pulls.map((pull) => [pull.number, pull]));
  const notices: GithubNotice[] = [];
  for (const pull of after.pulls) {
    const was = earlier.get(pull.number);
    if (!was || pull.merged) continue;
    const notice = (kind: GithubEvent, title: string, body: string, tab: PullTab) =>
      notices.push({ kind, title, body, target: { repo, number: pull.number, tab } });

    if (pull.reviewRequested.includes(viewer) && !was.reviewRequested.includes(viewer)) {
      notice(
        "reviewRequested",
        `Review requested on #${pull.number}`,
        `${pull.author ?? "Someone"} · ${pull.title}`,
        "files",
      );
    }
    if (pull.author !== viewer) continue;

    const failed = pull.checks?.failedNames ?? [];
    const failedBefore = was.checks?.failed ?? 0;
    if (failed.length && failedBefore === 0) {
      notice(
        "checksFailed",
        failed.length === 1 ? `${failed[0]} failed` : `${failed.length} checks failed`,
        label(pull),
        "checks",
      );
    }
    const newReviewers = pull.changesRequestedBy.filter((login) => !was.changesRequestedBy.includes(login));
    if (newReviewers.length) {
      const threads = pull.unresolvedThreads;
      notice(
        "changesRequested",
        `${names(newReviewers)} requested changes`,
        `#${pull.number}${threads ? ` · ${threads} open ${threads === 1 ? "thread" : "threads"}` : ` ${pull.title}`}`,
        "files",
      );
    } else if (pull.comments > was.comments && pull.lastCommenter && pull.lastCommenter !== viewer) {
      notice(
        "newComment",
        `New comment from ${pull.lastCommenter}`,
        label(pull),
        pull.unresolvedThreads > was.unresolvedThreads ? "files" : "conversation",
      );
    }
    if (pull.mergeable === "CONFLICTING" && was.mergeable === "MERGEABLE") {
      notice("conflict", `#${pull.number} has a merge conflict`, pull.title, "conversation");
    } else if (isReady(pull) && !isReady(was)) {
      const approved = pull.approvedBy.length ? ` · approved by ${names(pull.approvedBy)}` : "";
      notice("readyToMerge", `#${pull.number} is ready to merge`, `Checks passed${approved}`, "conversation");
    }
  }
  return notices;
}
