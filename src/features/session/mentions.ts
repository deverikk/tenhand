export type MentionKind = "files" | "sessions" | "pulls" | "issues";

export interface TypedMention {
  /** Where the @ is. */
  start: number;
  end: number;
  typed: string;
}

export interface Range {
  start: number;
  end: number;
}

/** The mention the caret is in, from its @ up to the caret. */
export function mentionWord(text: string, caret: number): TypedMention | null {
  const found = /(?:^|[\s(])@(?:"([^"\n]*)|([^\s@"]*))$/.exec(text.slice(0, caret));
  if (!found) return null;
  const quoted = found[1] !== undefined;
  const typed = found[1] ?? found[2];
  const rest = quoted ? /^[^"\n]*"/.exec(text.slice(caret)) : /^[^\s"]*/.exec(text.slice(caret));
  return { start: caret - typed.length - (quoted ? 2 : 1), end: caret + (rest?.[0].length ?? 0), typed };
}

/** How a path is written in a message. An open one is still being typed. */
export const pathMention = (path: string, open = false) =>
  /[\s"@(),;]/.test(path) ? `@"${path}${open ? "" : '"'}` : `@${path}`;

export const nameOf = (path: string) => path.replace(/\/$/, "").split("/").at(-1)!;
export const folderPart = (path: string) => path.replace(/[^/]+\/?$/, "").replace(/\/$/, "");

/** Every folder that holds a file, each ending in a slash. */
export function foldersOf(files: readonly string[]): string[] {
  const folders = new Set<string>();
  for (const file of files) {
    for (let at = file.lastIndexOf("/"); at > 0; at = file.lastIndexOf("/", at - 1)) {
      const folder = file.slice(0, at + 1);
      if (folders.has(folder)) break;
      folders.add(folder);
    }
  }
  return [...folders].sort();
}

function pathScore(path: string, word: string): number | null {
  const name = nameOf(path).toLowerCase();
  if (name.startsWith(word)) return 0;
  if (name.includes(word)) return 1;
  return path.toLowerCase().includes(word) ? 2 : null;
}

export function matchPaths(paths: readonly string[], typed: string, limit: number): string[] {
  const word = typed.toLowerCase();
  const found: { path: string; score: number }[] = [];
  for (const path of paths) {
    const score = pathScore(path, word);
    if (score !== null) found.push({ path, score });
  }
  return found
    .sort((a, b) => a.score - b.score || a.path.length - b.path.length || a.path.localeCompare(b.path))
    .slice(0, limit)
    .map(({ path }) => path);
}

/** What is directly inside a folder, when what is typed leads into one. */
export function browse(files: readonly string[], folders: readonly string[], typed: string) {
  const at = typed.lastIndexOf("/");
  if (at < 0) return null;
  const wanted = typed.slice(0, at + 1).toLowerCase();
  const folder = folders.find((one) => one.toLowerCase() === wanted);
  if (!folder) return null;
  const word = typed.slice(at + 1).toLowerCase();
  const inside = (path: string) => {
    if (!path.startsWith(folder) || path === folder) return false;
    const rest = path.slice(folder.length).replace(/\/$/, "");
    return !rest.includes("/") && rest.toLowerCase().includes(word);
  };
  return { folder, paths: [...files.filter(inside), ...folders.filter(inside)], filtered: word !== "" };
}

/** The finished mentions in a message. Session, pull request and issue names are those that go along with it. */
export function mentionRanges(text: string, known: (path: string) => boolean, names: readonly string[]): Range[] {
  const found: Range[] = [];
  for (const match of text.matchAll(/(^|[\s(])@(?:"([^"\n]+)"|([^\s"@]+))/g)) {
    const start = match.index + match[1].length;
    if (match[2] !== undefined) {
      if (known(match[2])) found.push({ start, end: match.index + match[0].length });
      continue;
    }
    const path = known(match[3]) ? match[3] : match[3].replace(/[.,;:!?)]+$/, "");
    if (known(path)) found.push({ start, end: start + 1 + path.length });
  }
  for (const name of names) {
    const written = writtenAs(name);
    for (let at = text.indexOf(written); at >= 0; at = text.indexOf(written, at + 1)) {
      const end = at + written.length;
      if (!/\w/.test(text[at - 1] ?? "") && !/\w/.test(text[end] ?? "")) found.push({ start: at, end });
    }
  }
  found.sort((a, b) => a.start - b.start || b.end - a.end);
  return found.filter((range, i) => !found.slice(0, i).some((before) => before.end > range.start));
}

/** `#108 Title` is written as its number, and a session as its title. */
export const writtenAs = (name: string) => /^#\d+(?= )/.exec(name)?.[0] ?? `@${name}`;

const LONGEST_NAME = 60;

export const sessionName = (title: string) => {
  const name = title.replace(/\s+/g, " ").trim();
  return name.length > LONGEST_NAME ? `${name.slice(0, LONGEST_NAME - 1).trimEnd()}…` : name;
};

export interface GithubItem {
  kind: "pull" | "issue";
  number: number;
  title: string;
  state: "Open" | "Draft" | "Merged" | "Closed";
}

export function matchItems(items: readonly GithubItem[], typed: string, limit: number): GithubItem[] {
  const word = typed.toLowerCase();
  const digits = /^\d+$/.test(word);
  return items
    .filter(({ number, title }) => (digits ? String(number).startsWith(word) : title.toLowerCase().includes(word)))
    .sort((a, b) => Number(String(b.number) === word) - Number(String(a.number) === word))
    .slice(0, limit);
}

export const aboutItem = ({ kind, number, title, state }: GithubItem, body: string) =>
  `${kind === "pull" ? "Pull request" : "Issue"} #${number}: ${title}\nState: ${state}\n\n${body.trim() || "It has no description."}`;

/** The text around what was typed, to show why it matched. */
export function matchedPart(text: string, typed: string): [string, string, string] {
  const at = typed ? text.toLowerCase().indexOf(typed.toLowerCase()) : -1;
  if (at < 0) return [text, "", ""];
  return [text.slice(0, at), text.slice(at, at + typed.length), text.slice(at + typed.length)];
}
