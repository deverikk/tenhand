import type { SessionSummary } from "./history";
import { timeAgo } from "./history";
import { fixPrompt, parseGithubLink, shortTitle } from "./githubLinks";

export type MarkState = "failed" | "ready" | "open" | "draft" | "merged" | "closed";

export interface PullMark {
  title: string;
  state: MarkState;
  failed: number;
  running: number;
  checks: number;
  failedNames: string[];
  /** When it was merged or closed, or last changed. */
  at: string;
  /** The last commit of its branch. */
  head?: string | null;
}

export interface SessionPull {
  sessionId: string;
  repo: string;
  number: number;
  /** Null until GitHub has been asked about it. */
  mark: PullMark | null;
  checkedAt: number | null;
}

export type KnownPull = SessionPull & { mark: PullMark };

/** Most urgent first. */
const URGENCY: MarkState[] = ["failed", "ready", "open", "draft", "merged", "closed"];

export const MARK_WORD: Record<MarkState, string> = {
  failed: "Checks failed",
  ready: "Ready to merge",
  open: "Open",
  draft: "Draft",
  merged: "Merged",
  closed: "Closed",
};

export const known = (pull: SessionPull): pull is KnownPull => pull.mark !== null;

export const finished = (pull: KnownPull) => pull.mark.state === "merged" || pull.mark.state === "closed";

export const byUrgency = (pulls: SessionPull[]): KnownPull[] =>
  pulls
    .filter(known)
    .sort((a, b) => URGENCY.indexOf(a.mark.state) - URGENCY.indexOf(b.mark.state) || b.number - a.number);

const count = (pulls: number) => `${pulls} pull request${pulls === 1 ? "" : "s"}`;

export const spokenMark = (pulls: KnownPull[]) =>
  pulls.length ? `${MARK_WORD[pulls[0].mark.state]}, ${count(pulls.length)}` : "";

export function markDetail(mark: PullMark, now: number): string {
  if (mark.state === "failed") return `${mark.failed} of ${mark.checks} failed`;
  if (mark.state === "open" && mark.running) return `${mark.running} check${mark.running === 1 ? "" : "s"} left`;
  if (mark.state !== "merged" && mark.state !== "closed") return MARK_WORD[mark.state];
  const ago = timeAgo(Date.parse(mark.at), now);
  return `${MARK_WORD[mark.state]} ${ago === "Just now" ? "just now" : ago}`;
}

export interface PullGroup {
  session: SessionSummary;
  pulls: KnownPull[];
}

/** A folded session answers for its subsessions too; unfolded, each row answers for itself. */
export function pullGroups(
  session: SessionSummary,
  subs: SessionSummary[],
  folded: boolean,
  pullsOf: (sessionId: string) => SessionPull[],
): PullGroup[] {
  if (subs.length && !folded) return [];
  return [session, ...subs]
    .map((each) => ({ session: each, pulls: byUrgency(pullsOf(each.id)) }))
    .filter((group) => group.pulls.length > 0);
}

/** One pull request two sessions share still counts once. */
export function pullsIn(groups: PullGroup[]): KnownPull[] {
  const seen = new Map<string, KnownPull>();
  for (const pull of groups.flatMap((group) => group.pulls)) seen.set(`${pull.repo}#${pull.number}`, pull);
  return byUrgency([...seen.values()]);
}

export const pullUrl = (pull: Pick<SessionPull, "repo" | "number">) =>
  `https://github.com/${pull.repo}/pull/${pull.number}`;

export const pullTitle = (pull: KnownPull) => shortTitle(pull.mark.title) || "Pull request";

export function fixChecksPrompt(pull: KnownPull): string {
  const [owner, repo] = pull.repo.split("/");
  const { failed, running, checks, failedNames } = pull.mark;
  return fixPrompt(
    { owner, repo, kind: "pull", id: String(pull.number), url: pullUrl(pull) },
    {
      state: "open",
      title: pull.mark.title,
      head: null,
      base: null,
      files: null,
      checks: { passed: checks - failed - running, failed, running, failedNames },
      mergedAt: null,
      reason: null,
    },
  );
}

/** A pasted link, owner/repo#12, #12 or 12; a bare number means this project's repository. */
export function parsePull(text: string, here: string | null): { repo: string; number: number } | null {
  const typed = text.trim();
  const link = parseGithubLink(typed);
  if (link) return link.kind === "pull" ? { repo: `${link.owner}/${link.repo}`, number: Number(link.id) } : null;
  const match = /^(?:([\w.-]+\/[\w.-]+)?#)?([1-9]\d{0,8})$/.exec(typed);
  const repo = match?.[1] ?? here;
  return match && repo ? { repo, number: Number(match[2]) } : null;
}

export type Unreachable = "signedOut" | "offline" | "other";

export function staleNote(pull: KnownPull, why: Unreachable, now: number): string {
  const ago = timeAgo(pull.checkedAt ?? now, now);
  const reason = why === "offline" ? "Can't reach GitHub now." : "GitHub isn't answering now.";
  return `${MARK_WORD[pull.mark.state]} ${ago === "Just now" ? "just now" : ago}. ${reason}`;
}
