export interface Branches {
  current: string | null;
  all: string[];
}

export interface Worktree {
  path: string;
  branch: string;
}

const FIX = /\b(fix(es|ed)?|bug|broken|crash(es)?|errors?|fail(s|ing)?|repair)\b/;
const CHORE = /\b(rename|bump|upgrade|clean ?up|chore|refactor|tidy|deps|dependencies)\b/;
const KINDS = new Set(["feat", "fix", "chore"]);
const FILLER = new Set([
  "a",
  "an",
  "the",
  "please",
  "can",
  "could",
  "would",
  "you",
  "i",
  "we",
  "lets",
  "let",
  "us",
  "me",
  "my",
  "our",
  "some",
  "just",
]);
const MAX_WORDS = 6;
const MAX_LENGTH = 48;

export function branchFromMessage(message: string): string {
  const line = message.trim().split("\n")[0].toLowerCase();
  const plain = line.normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/'/g, "");
  const kind = FIX.test(plain) ? "fix" : CHORE.test(plain) ? "chore" : "feat";
  const words = (plain.match(/[a-z0-9]+/g) ?? []).filter((word) => !FILLER.has(word));
  if (KINDS.has(words[0]) || (kind === "fix" && FIX.test(words[0] ?? ""))) words.shift();

  let slug = "";
  for (const word of words.slice(0, MAX_WORDS)) {
    const next = slug ? `${slug}-${word}` : word;
    if (next.length > MAX_LENGTH) break;
    slug = next;
  }
  return slug ? `${kind}/${slug}` : "";
}

export function worktreePath(project: string, branch: string): string {
  const folder =
    branch
      .split("/")
      .at(-1)
      ?.replace(/[^\p{L}\p{N}.-]/gu, "-") ?? "";
  return `${project.replace(/[\\/]+$/, "")}-wt\\${folder}`;
}

export function shortPath(path: string, parts = 3): string {
  const pieces = path.split(/[\\/]/);
  return pieces.length > parts ? `…\\${pieces.slice(-parts).join("\\")}` : path;
}

export interface WorktreeStatus {
  branch: string | null;
  ahead: number;
  behind: number;
}

const commits = (n: number) => `${n} ${n === 1 ? "commit" : "commits"}`;

export function worktreeTip(status: WorktreeStatus | null, path: string, base: string | null): string {
  const branch = status ? (status.branch ?? "Detached") : (path.split(/[\\/]/).at(-1) ?? path);
  if (!status || !base) return `${branch}\n${shortPath(path)}`;
  const parts = [status.ahead ? `${commits(status.ahead)} ahead` : "no commits yet"];
  if (status.behind) parts.push(`${status.behind} behind`);
  return `${branch}\n${shortPath(path)} · From ${base} · ${parts.join(", ")}`;
}

export function continuationPrompt(
  prompt: string,
  from: { title: string; branch: string },
  startsFromIt: boolean,
): string {
  const where = startsFromIt
    ? `This worktree starts from its branch ${from.branch}, so that work is already here.`
    : `That work is on the branch ${from.branch}.`;
  return `${prompt}\n\n(This continues the session “${from.title}”. ${where})`;
}
