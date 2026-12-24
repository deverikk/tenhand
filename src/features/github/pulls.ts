import { timeAgo } from "../session/history";
import type { ChangedFile } from "../session/review";
import { addRows, mergeHead, type Page } from "./paging";

export interface Checks {
  passed: number;
  failed: number;
  running: number;
  failedNames: string[];
}

export interface Pull {
  number: number;
  title: string;
  url: string;
  draft: boolean;
  merged: boolean;
  author: string | null;
  head: string;
  updatedAt: string;
  mergedAt: string | null;
  reviewDecision: string | null;
  reviewRequested: string[];
  changesRequestedBy: string[];
  approvedBy: string[];
  unresolvedThreads: number;
  checks: Checks | null;
  /** MERGEABLE, CONFLICTING or UNKNOWN while GitHub works it out. */
  mergeable: string | null;
  comments: number;
  lastCommenter: string | null;
}

export interface PullDetail {
  number: number;
  title: string;
  body: string;
  url: string;
  draft: boolean;
  merged: boolean;
  closed: boolean;
  author: string | null;
  head: string;
  base: string;
  headSha: string;
  sameRepo: boolean;
  mergeBase: string;
  additions: number;
  deletions: number;
  commits: number;
  files: ChangedFile[];
}

export type PullState = "open" | "draft" | "merged" | "closed";

export function stateOf(pull: { merged: boolean; draft: boolean; closed?: boolean }): PullState {
  if (pull.merged) return "merged";
  if (pull.closed) return "closed";
  return pull.draft ? "draft" : "open";
}

/** "You want to merge 3 commits", as GitHub words it. */
export function mergeLine(pull: PullDetail, viewer: string | undefined) {
  const you = pull.author !== null && pull.author === viewer;
  const who = you ? "You" : (pull.author ?? "Someone");
  const commits = plural(pull.commits, "commit");
  if (pull.merged) return `${who} merged ${commits}`;
  return `${who} ${you ? "want" : "wants"} to merge ${commits}`;
}

export interface PullList {
  viewer: string;
  pulls: Pull[];
  openIssues: number;
  /** How many are open on GitHub, loaded or not. */
  openPulls: number;
  nextOpen: string | null;
  nextMerged: string | null;
}

const openOf = (list: PullList) => list.pulls.filter((pull) => !pull.merged);
const mergedOf = (list: PullList) => list.pulls.filter((pull) => pull.merged);

export function addPulls(list: PullList, page: Page<Pull>, merged: boolean): PullList {
  if (merged)
    return { ...list, pulls: [...openOf(list), ...addRows(mergedOf(list), page.rows)], nextMerged: page.next };
  return {
    ...list,
    pulls: [...addRows(openOf(list), page.rows), ...mergedOf(list)],
    openPulls: page.total,
    nextOpen: page.next,
  };
}

/** A new read of the list, keeping the rows loaded before that it didn't read again. */
export function mergePulls(before: PullList, fetched: PullList): PullList {
  const merged = mergeHead(
    { rows: mergedOf(before), next: before.nextMerged },
    { rows: mergedOf(fetched), next: fetched.nextMerged },
  );
  const nowMerged = new Set(merged.rows.map((pull) => pull.number));
  const open = mergeHead(
    { rows: openOf(before).filter((pull) => !nowMerged.has(pull.number)), next: before.nextOpen },
    { rows: openOf(fetched), next: fetched.nextOpen },
  );
  return { ...fetched, pulls: [...open.rows, ...merged.rows], nextOpen: open.next, nextMerged: merged.next };
}

export const openLoaded = (list: PullList) => openOf(list).length;
export const mergedLoaded = (list: PullList) => mergedOf(list).length;

/** Whether pull requests merged this week may still be missing. Merging updates one, so older updates rule it out. */
export function moreMergedThisWeek(list: PullList, now: number) {
  const oldest = mergedOf(list).at(-1);
  return list.nextMerged !== null && oldest !== undefined && now - time(oldest.updatedAt) <= WEEK;
}

export type ListError =
  | { kind: "signedOut" }
  | { kind: "noAccess" }
  | { kind: "offline" }
  | { kind: "rateLimited"; until: number }
  | { kind: "failed"; message: string };

export type Filter = "yours" | "review" | "all";

export const FILTERS: { value: Filter; label: string }[] = [
  { value: "yours", label: "Yours" },
  { value: "review", label: "Review requested" },
  { value: "all", label: "All open" },
];

export type GroupId = "needs" | "waiting" | "merged";

export interface Group {
  id: GroupId;
  title: string;
  pulls: Pull[];
}

const WEEK = 7 * 24 * 60 * 60 * 1000;

const time = (iso: string | null) => (iso ? Date.parse(iso) : 0);

export function needsYou(pull: Pull, viewer: string) {
  if (pull.merged) return false;
  if (pull.reviewRequested.includes(viewer)) return true;
  if (pull.author !== viewer || pull.draft) return false;
  return (pull.checks?.failed ?? 0) > 0 || pull.changesRequestedBy.length > 0;
}

function shown(pull: Pull, viewer: string, filter: Filter) {
  if (filter === "yours") return pull.author === viewer;
  if (filter === "review") return !pull.merged && pull.reviewRequested.includes(viewer);
  return true;
}

function matches(pull: Pull, query: string) {
  const q = query.trim().toLowerCase().replace(/^#/, "");
  return !q || pull.title.toLowerCase().includes(q) || String(pull.number).startsWith(q);
}

/** You first, then what's waiting on others, then what merged in the last week. */
export function groupPulls(
  list: PullList,
  filter: Filter,
  query: string,
  now: number,
  needs: (pull: Pull, viewer: string) => boolean = needsYou,
): Group[] {
  const groups: Group[] = [
    { id: "needs", title: "Needs you", pulls: [] },
    { id: "waiting", title: "Waiting", pulls: [] },
    { id: "merged", title: "Merged this week", pulls: [] },
  ];
  for (const pull of list.pulls) {
    if (!shown(pull, list.viewer, filter) || !matches(pull, query)) continue;
    if (pull.merged) {
      if (now - time(pull.mergedAt) <= WEEK) groups[2].pulls.push(pull);
    } else {
      groups[needs(pull, list.viewer) ? 0 : 1].pulls.push(pull);
    }
  }
  return groups.filter((group) => group.pulls.length > 0);
}

function lower(label: string) {
  return /^\d/.test(label) ? label : label[0].toLowerCase() + label.slice(1);
}

function plural(count: number, word: string) {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

export function statusLine(pull: Pull, viewer: string, now: number): string {
  if (pull.merged) return `Merged ${lower(timeAgo(time(pull.mergedAt), now))}`;
  const checks = pull.checks;
  if (checks && checks.failed > 0) return `${plural(checks.failed, "check")} failed`;
  if (pull.changesRequestedBy.length > 0) return `Changes requested by ${pull.changesRequestedBy.join(", ")}`;
  if (pull.reviewRequested.includes(viewer)) return `${pull.author ?? "Someone"} asked for your review`;
  if (checks && checks.running > 0) {
    const total = checks.passed + checks.failed + checks.running;
    return `Checks running · ${total - checks.running} of ${total}`;
  }
  if (pull.draft) return `Draft · ${lower(timeAgo(time(pull.updatedAt), now))}`;
  if (pull.reviewDecision === "APPROVED") return "Approved · ready to merge";
  if (pull.reviewRequested.length > 0) return `Waiting for ${pull.reviewRequested.join(", ")}`;
  return `Updated ${lower(timeAgo(time(pull.updatedAt), now))}`;
}

export type Badge = "failed" | "running" | "passed" | "threads" | null;

export function badgeOf(pull: Pull): Badge {
  if (pull.merged) return null;
  if (pull.unresolvedThreads > 0 && pull.changesRequestedBy.length > 0) return "threads";
  const checks = pull.checks;
  if (!checks) return null;
  if (checks.failed > 0) return "failed";
  if (checks.running > 0) return "running";
  return "passed";
}

export const updatedAgo = (checkedAt: number, now: number) => `Updated ${lower(timeAgo(checkedAt, now))}`;

export function freshness(checkedAt: number, now: number) {
  const seconds = Math.max(0, Math.round((now - checkedAt) / 1000));
  if (seconds < 60) return `Updated ${seconds} s ago`;
  return updatedAgo(checkedAt, now);
}

const clock = (time: number) => new Date(time).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

export function footerText(
  checkedAt: number | undefined,
  loading: boolean,
  offline: boolean,
  now: number,
  limitedUntil: number | null = null,
) {
  if (limitedUntil !== null && limitedUntil > now)
    return `GitHub asked us to slow down. Next check ${clock(limitedUntil)}.`;
  if (checkedAt === undefined) return loading ? "Checking GitHub…" : "";
  if (offline) return `Offline · showing what we saw at ${clock(checkedAt)}`;
  return freshness(checkedAt, now);
}

export function explain(error: unknown) {
  const known = error as ListError | undefined;
  if (known?.kind === "failed") return known.message;
  if (known?.kind === "offline") return "Couldn't reach GitHub.";
  if (known?.kind === "rateLimited") return `GitHub asked us to slow down. Try again after ${clock(known.until)}.`;
  if (known?.kind === "noAccess") return "Your account can't see this pull request.";
  if (known?.kind === "signedOut") return "Sign in to GitHub in Settings › Account.";
  return String(error);
}
