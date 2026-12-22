export interface SearchHit {
  line: number | null;
  text: string;
  /** False for a line shown around a match. */
  match: boolean;
}

export interface SearchFile {
  path: string;
  hits: SearchHit[];
  /** How many matches it has, when the search only counted them. */
  count?: number;
}

export interface SearchResults {
  kind: "lines" | "files" | "counts";
  files: SearchFile[];
  total: number;
  /** The search stopped at a limit, so there may be more. */
  limited: boolean;
}

type Input = Record<string, unknown> | undefined;

const text = (value: unknown) => (typeof value === "string" ? value : "");

const NOTHING = /^No (files|matches) found/;
const LIMITED = /^[[(](Showing results|Results are truncated)/;
const FOUND = /^Found (\d+) (files?|total occurrences?|matches)\b/;
const NUMBERED = /^((?:[A-Za-z]:)?[^:]+):(\d+):(.*)$/;
const UNNUMBERED = /^((?:[A-Za-z]:)?[^:]+):(.*)$/;
const COUNTED = /^((?:[A-Za-z]:)?[^:]+):(\d+)$/;
const ONE_FILE = /^(\d+)([:-])(.*)$/;

function matchedLines(lines: string[], input: Input): SearchFile[] | null {
  const files = new Map<string, SearchFile>();
  const add = (path: string, hit: SearchHit) => {
    if (!files.has(path)) files.set(path, { path, hits: [] });
    files.get(path)!.hits.push(hit);
  };
  const searched = text(input?.path);
  const numbered = input?.["-n"] !== false;
  const paths = new Set(
    numbered ? lines.flatMap((line) => (ONE_FILE.test(line) ? [] : (NUMBERED.exec(line)?.[1] ?? []))) : [],
  );
  for (const line of lines) {
    if (line === "--") continue;
    const alone = numbered && searched ? ONE_FILE.exec(line) : null;
    if (alone) {
      add(searched, { line: Number(alone[1]), text: alone[3], match: alone[2] === ":" });
      continue;
    }
    const match = numbered ? NUMBERED.exec(line) : null;
    if (match) {
      add(match[1], { line: Number(match[2]), text: match[3], match: true });
      continue;
    }
    // Lines around a match are written path-12-text, and a path may hold dashes of its own.
    const path = [...paths].find((known) => line.startsWith(`${known}-`));
    const around = path === undefined ? null : /^(\d+)-(.*)$/.exec(line.slice(path.length + 1));
    if (around) {
      add(path!, { line: Number(around[1]), text: around[2], match: false });
      continue;
    }
    const loose = numbered ? null : UNNUMBERED.exec(line);
    if (!loose) return null;
    add(loose[1], { line: null, text: loose[2], match: true });
  }
  return [...files.values()];
}

/** What Grep or Glob found, or null when its output isn't one this knows. */
export function searchResults(name: string, input: Input, output: string | undefined): SearchResults | null {
  if (output === undefined) return null;
  const mode = name === "Glob" ? "files_with_matches" : text(input?.output_mode) || "files_with_matches";
  const kind = mode === "content" ? "lines" : mode === "count" ? "counts" : "files";
  if (NOTHING.test(output)) return { kind, files: [], total: 0, limited: false };

  const all = output.split(/\r?\n/).filter((line) => line.trim());
  const limited = all.some((line) => LIMITED.test(line));
  const lines = all.filter((line) => !LIMITED.test(line) && !FOUND.test(line));
  if (kind === "lines") {
    const files = matchedLines(lines, input);
    if (!files?.length) return null;
    const total = files.reduce((sum, file) => sum + file.hits.filter((hit) => hit.match).length, 0);
    return { kind, files, total, limited };
  }
  if (kind === "counts") {
    const files = lines.map((line): SearchFile | null => {
      const [, path, count] = COUNTED.exec(line) ?? [];
      return path ? { path, hits: [], count: Number(count) } : null;
    });
    if (!files.length || !files.every((file) => file !== null)) return null;
    return { kind, files, total: files.reduce((sum, file) => sum + (file.count ?? 0), 0), limited };
  }
  return { kind, files: lines.map((path) => ({ path, hits: [] })), total: lines.length, limited };
}

const count = (n: number, word: string) => `${n.toLocaleString()} ${word}${n === 1 ? "" : "s"}`;

export function foundText({ kind, files, total, limited }: SearchResults): string {
  if (!files.length) return "Nothing found";
  const plus = limited ? "+" : "";
  if (kind === "files") return limited ? `${total.toLocaleString()}+ files` : count(total, "file");
  return `${total.toLocaleString()}${plus} in ${count(files.length, "file")}`;
}

const LONGEST = 300;
const MAX_MARKS = 20;
// JavaScript backtracks where ripgrep doesn't, so a pattern that repeats a repeat could hang the window.
const MAY_HANG = /[+*}]\)*[+*{]|\([^)]*[+*|][^)]*\)[+*{]/;

/** A pattern written for ripgrep as one JavaScript can mark matches with, or null when it can't. */
export function markPattern(input: Input): RegExp | null {
  const written = text(input?.pattern);
  const pattern = written.replace(/^\(\?i\)/, "");
  if (!pattern || MAY_HANG.test(pattern)) return null;
  try {
    return new RegExp(pattern, pattern !== written || input?.["-i"] === true ? "gi" : "g");
  } catch {
    return null;
  }
}

export interface Marked {
  text: string;
  hit: boolean;
}

export function markMatches(line: string, pattern: RegExp | null): Marked[] {
  const shown = line.trimStart();
  const cut = shown.length > LONGEST ? `${shown.slice(0, LONGEST)}…` : shown;
  if (!pattern) return [{ text: cut, hit: false }];
  const parts: Marked[] = [];
  let last = 0;
  for (const match of cut.matchAll(pattern)) {
    if (!match[0]) continue;
    if (parts.length > MAX_MARKS * 2) break;
    if (match.index > last) parts.push({ text: cut.slice(last, match.index), hit: false });
    parts.push({ text: match[0], hit: true });
    last = match.index + match[0].length;
  }
  if (last < cut.length || !parts.length) parts.push({ text: cut.slice(last), hit: false });
  return parts;
}

export interface WebResult {
  title: string;
  url: string;
  site: string;
}

export function webResults(output: string | undefined): WebResult[] | null {
  const lists = [...(output ?? "").matchAll(/^Links: (\[.*\])\s*$/gm)];
  if (!lists.length) return null;
  const seen = new Set<string>();
  return lists.flatMap(([, list]) => {
    let links: unknown;
    try {
      links = JSON.parse(list);
    } catch {
      return [];
    }
    if (!Array.isArray(links)) return [];
    return links.flatMap((link: { title?: unknown; url?: unknown } | null) => {
      const url = text(link?.url);
      if (!/^https?:/i.test(url) || seen.has(url)) return [];
      seen.add(url);
      const site = siteOf(url);
      return [{ title: text(link?.title) || site, url, site }];
    });
  });
}

export function siteOf(url: string): string {
  try {
    return new URL(url).host.replace(/^www\./, "");
  } catch {
    return url;
  }
}
