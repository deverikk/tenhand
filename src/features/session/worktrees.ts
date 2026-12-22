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
  base: string;
  ahead: number;
  behind: number;
}

const commits = (n: number) => `${n} ${n === 1 ? "commit" : "commits"}`;

export function worktreeTip(status: WorktreeStatus | null, path: string, base: string | null): string {
  const branch = status ? (status.branch ?? "Detached") : (path.split(/[\\/]/).at(-1) ?? path);
  if (!status || !base) return `${branch}\n${shortPath(path)}`;
  const parts = [status.ahead ? `${commits(status.ahead)} ahead` : "no commits yet"];
  if (status.behind) parts.push(`${status.behind} behind`);
  const against = status.base === base ? `From ${base}` : `Compared to ${status.base}`;
  return `${branch}\n${shortPath(path)} · ${against} · ${parts.join(", ")}`;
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

export const samePlacePrompt = (prompt: string, title: string) =>
  `${prompt}\n\n(This continues the session “${title}” in the same folder. Its changes are already here.)`;

export interface ListedWorktree {
  path: string;
  branch: string | null;
  main: boolean;
  missing: boolean;
  locked: boolean;
  changed: number;
  added: number;
  removed: number;
  ahead: number;
  behind: number;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export const branchName = (tree: ListedWorktree) => tree.branch ?? `Detached (${tree.path.split(/[\\/]/).at(-1)})`;

export function comparedText(tree: ListedWorktree): string {
  if (tree.main) return "—";
  if (tree.missing) return "Folder missing";
  const parts = [tree.ahead && `${tree.ahead} ahead`, tree.behind && `${tree.behind} behind`].filter(Boolean);
  return parts.length ? parts.join(", ") : "Up to date";
}

export const canCleanUp = (tree: ListedWorktree, busy: boolean) =>
  !tree.main && !tree.locked && !busy && (tree.missing || (tree.changed === 0 && tree.ahead === 0));

export function formatSize(bytes: number): string {
  const units = ["bytes", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  const digits = unit >= 3 && value < 10 ? 1 : 0;
  return `${value.toFixed(digits)} ${units[unit]}`;
}

export function removeWarning(tree: ListedWorktree): string {
  const kept = `The branch ${branchName(tree)} and its session stay.`;
  if (tree.missing) return `Its folder is already gone, so this only forgets it. ${kept}`;
  const lost = tree.changed
    ? ` Its ${plural(tree.changed, "uncommitted change")} ${tree.changed === 1 ? "is" : "are"} lost, and that can't be undone.`
    : "";
  return `Deletes the folder ${shortPath(tree.path)}. ${kept}${lost}`;
}

export function cleanUpWarning(trees: ListedWorktree[], main: string): string {
  const names = trees.map(branchName);
  const list = names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0];
  return `Deletes the ${trees.length === 1 ? "folder" : "folders"} of ${list}. Nothing in them is missing from ${main}. Their branches and sessions stay.`;
}
