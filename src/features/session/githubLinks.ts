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
  /** Which a number turned out to be; GitHub numbers issues and pull requests together. */
  kind?: "pull" | "issue" | null;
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

// #123 or owner/repo#123 standing on its own: not in a word, a URL path or an entity like &#39;.
const REFERENCE = /(^|[^\w/#&@.-])(?:([\w-]+)\/([\w.-]+))?#([1-9]\d*)(?![\w-])/g;

export interface FoundRef {
  index: number;
  length: number;
  ref: GithubRef;
}

/** Issue and pull request references in plain text; a bare #123 needs the session's repository. */
export function findRefs(text: string, here: string | null): FoundRef[] {
  const found: FoundRef[] = [];
  const [hereOwner, hereRepo] = here?.split("/") ?? [];
  for (const match of text.matchAll(REFERENCE)) {
    const [whole, lead, owner = hereOwner, repo = hereRepo, id] = match;
    if (!owner || !repo) continue;
    found.push({
      index: match.index + lead.length,
      length: whole.length - lead.length,
      ref: { owner, repo, kind: "issue", id, url: `https://github.com/${owner}/${repo}/issues/${id}` },
    });
  }
  return found;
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

export const shownKind = (ref: GithubRef, state?: LinkState | null): LinkKind => state?.kind ?? ref.kind;

export function chipLabel(ref: GithubRef, state?: LinkState | null): string {
  const kind = shownKind(ref, state);
  const name = kind === "commit" ? `${KIND_WORD.commit} ${ref.id.slice(0, 7)}` : `${KIND_WORD[kind]} ${ref.id}`;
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
const SAVED_MAX = 500;

/** A merged pull request or a commit can't change again. */
export const isFinal = (state: LinkState) => state.state === "merged" || state.state === "commit";

const unknownState = (reason: string): LinkState => ({
  state: "unknown",
  title: null,
  head: null,
  base: null,
  files: null,
  checks: null,
  mergedAt: null,
  reason,
});

export interface LinkStore {
  load(): string | null;
  save(text: string): void;
}

type Known = { at: number; state: LinkState };

/**
 * One read per link per minute, shared by every chip showing it. What is known is
 * kept so a chip can be drawn complete; final states outlive the app through `store`.
 */
export function createLinkCache(
  read: (ref: GithubRef) => Promise<LinkState>,
  { now = () => Date.now(), store }: { now?: () => number; store?: LinkStore } = {},
) {
  const key = (ref: GithubRef) => `${ref.owner}/${ref.repo}/${ref.kind}/${ref.id}`.toLowerCase();
  const known = new Map<string, Known>();
  const pending = new Map<string, Promise<LinkState>>();

  try {
    const saved = JSON.parse(store?.load() ?? "{}") as Record<string, Known>;
    for (const [k, entry] of Object.entries(saved)) if (entry?.state && isFinal(entry.state)) known.set(k, entry);
  } catch {
    // A broken save only costs one read per link.
  }

  const persist = () => {
    if (!store) return;
    const finals = [...known].filter(([, entry]) => isFinal(entry.state)).slice(-SAVED_MAX);
    try {
      store.save(JSON.stringify(Object.fromEntries(finals)));
    } catch (error) {
      console.error("[links] could not save link states", error);
    }
  };

  return {
    get(ref: GithubRef): Promise<LinkState> {
      const k = key(ref);
      const hit = known.get(k);
      if (hit && (isFinal(hit.state) || now() - hit.at < FRESH_FOR)) return Promise.resolve(hit.state);
      const waiting = pending.get(k);
      if (waiting) return waiting;
      const value = read(ref)
        .catch((error) => unknownState(String(error)))
        .then((state) => {
          pending.delete(k);
          known.delete(k);
          known.set(k, { at: now(), state });
          if (isFinal(state)) persist();
          return state;
        });
      pending.set(k, value);
      return value;
    },
    /** The last state read for a link, however old, to draw a chip without waiting. */
    known(ref: GithubRef): LinkState | undefined {
      return known.get(key(ref))?.state;
    },
  };
}
