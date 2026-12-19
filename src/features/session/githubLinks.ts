export type LinkKind = "pull" | "issue" | "commit";

export interface GithubRef {
  owner: string;
  repo: string;
  kind: LinkKind;
  id: string;
  url: string;
}

export interface LinkChecks {
  passed: number;
  failed: number;
  running: number;
  failedNames: string[];
}

export interface LinkState {
  state: "open" | "draft" | "merged" | "closed" | "commit" | "unknown";
  title: string | null;
  head: string | null;
  base: string | null;
  files: number | null;
  checks: LinkChecks | null;
  mergedAt: string | null;
  reason: string | null;
}

const LINK =
  /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/(?:(pull)\/(\d+)|(issues)\/(\d+)|(commit)\/([0-9a-f]{7,40}))(?:[/?#][^\s]*)?$/i;

export function parseGithubLink(href: string): GithubRef | null {
  const match = LINK.exec(href);
  if (!match) return null;
  const [, owner, repo] = match;
  const kind: LinkKind = match[3] ? "pull" : match[5] ? "issue" : "commit";
  const id = match[4] ?? match[6] ?? match[8].toLowerCase();
  return { owner, repo, kind, id, url: href };
}

const sameRepo = (ref: GithubRef, here: string | null) =>
  !!here && `${ref.owner}/${ref.repo}`.toLowerCase() === here.toLowerCase();

/** Links into this session's repository drop the owner, like GitHub does. */
export function refLabel(ref: GithubRef, here: string | null): string {
  const slug = sameRepo(ref, here) ? "" : `${ref.owner}/${ref.repo}`;
  if (ref.kind === "commit") return slug ? `${slug}@${ref.id.slice(0, 7)}` : ref.id.slice(0, 7);
  return `${slug}#${ref.id}`;
}

/** The icon already says what it is, so the chip leaves out a conventional prefix like "feat(preview):". */
export const shortTitle = (title: string) => title.replace(/^[a-z]+(\([^)]*\))?!?:\s+/i, "");

const KIND_WORD: Record<LinkKind, string> = { pull: "Pull request", issue: "Issue", commit: "Commit" };

export const STATE_WORD: Record<LinkState["state"], string> = {
  open: "Open",
  draft: "Draft",
  merged: "Merged",
  closed: "Closed",
  commit: "Commit",
  unknown: "Unknown",
};

export function chipLabel(ref: GithubRef, state?: LinkState | null): string {
  const name = ref.kind === "commit" ? `${KIND_WORD.commit} ${ref.id.slice(0, 7)}` : `${KIND_WORD[ref.kind]} ${ref.id}`;
  if (!state || state.state === "unknown") return name;
  const word = state.state === "commit" ? "" : `, ${STATE_WORD[state.state].toLowerCase()}`;
  return state.title ? `${name}${word}: ${shortTitle(state.title)}` : `${name}${word}`;
}

export const checksFailed = (state: LinkState) => (state.checks?.failed ?? 0) > 0;

export function fixPrompt(ref: GithubRef, state: LinkState): string {
  const names = state.checks?.failedNames ?? [];
  const which = names.length ? ` (${names.join(", ")})` : "";
  const them = names.length === 1 ? "it" : "them";
  return `Checks are failing on ${ref.url}${which}. Look at the failing ${names.length === 1 ? "check" : "checks"} and fix ${them}.`;
}

const FRESH_FOR = 60_000;

/** One read per link per minute, shared by every chip showing it. */
export function createLinkCache(read: (ref: GithubRef) => Promise<LinkState>, now = () => Date.now()) {
  const entries = new Map<string, { at: number; value: Promise<LinkState> }>();
  const key = (ref: GithubRef) => `${ref.owner}/${ref.repo}/${ref.kind}/${ref.id}`.toLowerCase();
  return {
    get(ref: GithubRef): Promise<LinkState> {
      const hit = entries.get(key(ref));
      if (hit && now() - hit.at < FRESH_FOR) return hit.value;
      const value = read(ref).catch((error): LinkState => ({
        state: "unknown",
        title: null,
        head: null,
        base: null,
        files: null,
        checks: null,
        mergedAt: null,
        reason: String(error),
      }));
      entries.set(key(ref), { at: now(), value });
      return value;
    },
    peek(ref: GithubRef) {
      return entries.get(key(ref))?.value;
    },
  };
}
