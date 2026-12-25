import { nameOf } from "./mentions";

export type Mark = "M" | "A" | "R";

export const MARK_WORDS: Record<Mark, string> = { M: "changed", A: "new", R: "renamed" };

/** Paths are relative with forward slashes, and those of folders end in one. */
export interface Listing {
  git: boolean;
  files: string[];
  marks: Record<string, Mark>;
  ignored: string[];
  cut: boolean;
}

export interface TreeRow {
  path: string;
  name: string;
  /** Counted from 1. */
  level: number;
  folder: boolean;
  open: boolean;
  mark: Mark | null;
  ignored: boolean;
  /** Its place among the others in its folder. */
  place: number;
  of: number;
}

export interface FileTree {
  inside: ReadonlyMap<string, readonly string[]>;
  /** Folders that are only listed once they're opened. */
  unlisted: ReadonlySet<string>;
  ignored: ReadonlySet<string>;
  marks: Readonly<Record<string, Mark>>;
}

const isFolder = (path: string) => path.endsWith("/");
const parentOf = (path: string) => path.slice(0, path.lastIndexOf("/", path.length - 2) + 1);

const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
const inOrder = (a: string, b: string) =>
  Number(isFolder(b)) - Number(isFolder(a)) || byName.compare(nameOf(a), nameOf(b));

export function buildTree(
  listing: Listing,
  opened: ReadonlyMap<string, readonly string[]>,
  onlyChanged = false,
): FileTree {
  const inside = new Map<string, string[]>([["", []]]);
  const unlisted = new Set<string>();
  const add = (path: string) => {
    const parent = parentOf(path);
    let siblings = inside.get(parent);
    if (!siblings) {
      siblings = [];
      inside.set(parent, siblings);
      unlisted.delete(parent);
      add(parent);
    }
    siblings.push(path);
    if (isFolder(path) && !inside.has(path)) unlisted.add(path);
  };
  const files = onlyChanged ? listing.files.filter((file) => file in listing.marks) : listing.files;
  for (const file of files) add(file);
  const ignored = new Set<string>();
  if (!onlyChanged) {
    for (const path of listing.ignored) {
      if (inside.has(path)) continue;
      ignored.add(path);
      add(path);
    }
    for (const [folder, paths] of opened) {
      if (!unlisted.has(folder)) continue;
      unlisted.delete(folder);
      inside.set(folder, []);
      for (const path of paths) add(path);
    }
  }
  return { inside, unlisted, ignored, marks: listing.marks };
}

/** What the tree shows from top to bottom. */
export function treeRows(tree: FileTree, open: ReadonlySet<string>): TreeRow[] {
  const rows: TreeRow[] = [];
  const show = (folder: string, level: number, ignored: boolean) => {
    const paths = [...(tree.inside.get(folder) ?? [])].sort(inOrder);
    paths.forEach((path, index) => {
      const row: TreeRow = {
        path,
        name: nameOf(path),
        level,
        folder: isFolder(path),
        open: isFolder(path) && open.has(path),
        mark: tree.marks[path] ?? null,
        ignored: ignored || tree.ignored.has(path),
        place: index + 1,
        of: paths.length,
      };
      rows.push(row);
      if (row.open) show(path, level + 1, row.ignored);
    });
  };
  show("", 1, false);
  return rows;
}

/** The folders a file is in, from the top. */
export function foldersAbove(path: string): string[] {
  const folders: string[] = [];
  for (let at = path.indexOf("/"); at >= 0 && at < path.length - 1; at = path.indexOf("/", at + 1)) {
    folders.push(path.slice(0, at + 1));
  }
  return folders;
}

export function parentRow(rows: readonly TreeRow[], index: number): number {
  let at = index - 1;
  while (at >= 0 && rows[at].level >= rows[index].level) at--;
  return at;
}

/** How a row is read out; its depth is known already. */
export const spokenRow = ({ name, mark, ignored }: Pick<TreeRow, "name" | "mark" | "ignored">) =>
  [name, mark && MARK_WORDS[mark], ignored && "ignored by git"].filter(Boolean).join(", ");

/** The one stretch that differs, so that what is around it stays where it is. */
export function changeBetween(before: string, after: string): { from: number; to: number; insert: string } | null {
  if (before === after) return null;
  const shortest = Math.min(before.length, after.length);
  let from = 0;
  while (from < shortest && before[from] === after[from]) from++;
  let end = 0;
  while (end < shortest - from && before[before.length - 1 - end] === after[after.length - 1 - end]) end++;
  return { from, to: before.length - end, insert: after.slice(from, after.length - end) };
}

const SECRET_NAMES =
  /^(\.env(\..+)?|.+\.env|\.npmrc|\.pypirc|\.netrc|_netrc|\.pgpass|\.htpasswd|\.git-credentials|\.dockercfg|id_(rsa|dsa|ecdsa|ed25519)|(client_)?secrets?([_-].*)?\.(json|ya?ml|toml|ini|txt|xml|properties)|([\w.-]+[._-])?credentials?([_-][\w-]*)?(\.(json|ya?ml|toml|ini|txt|csv|xml))?|service[-_]?account.*\.json|.+\.(pem|key|p12|pfx|jks|keystore|kdbx|ppk|tfvars|tfstate))$/i;
const EXAMPLES = /[._-](example|sample|template|dist|defaults?)(\.[a-z]+)?$/i;

export function mayHoldSecrets(path: string): boolean {
  const name = nameOf(path.replaceAll("\\", "/"));
  if (EXAMPLES.test(name)) return false;
  return SECRET_NAMES.test(name) || /(^|[\\/])\.(ssh|aws|gnupg)[\\/](?!config$|known_hosts$|.+\.pub$)/i.test(path);
}

export const isMarkdown = (path: string) => /\.(md|markdown|mdown)$/i.test(path);

/** Notes at the top of a Markdown file, which would read as a line and a heading, become a block of their own. */
export const withFrontMatter = (text: string) =>
  text.replace(/^---\r?\n([\s\S]*?)\r?\n---[ \t]*(\r?\n|$)/, (_, notes: string) => `\`\`\`yaml\n${notes}\n\`\`\`\n`);

export interface Lines {
  from: number;
  to: number;
}

export const linesText = ({ from, to }: Lines) => (from === to ? `line ${from}` : `lines ${from} to ${to}`);
