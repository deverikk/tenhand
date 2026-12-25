import type { Mark } from "./fileTree";
import { folderPart, nameOf } from "./mentions";

const MOST = 100;

export interface Asked {
  words: string[];
  line: number | null;
}

/** What is typed to go to a file: parts of its path in any order, and `:42` for a line. */
export function parseAsked(typed: string): Asked {
  const [, text, line] = /^(.*?)(?::(\d*))?$/.exec(typed.trim())!;
  const words = text.toLowerCase().replaceAll("\\", "/").split(/\s+/).filter(Boolean);
  return { words, line: line ? Number(line) || null : null };
}

export interface FoundFile {
  path: string;
  mark: Mark | null;
}

const starts = (text: string, at: number, original: string) =>
  at === 0 || /[\s\-_/.]/.test(text[at - 1]) || (/[a-z\d]/.test(original[at - 1]) && /[A-Z]/.test(original[at]));

/** 0 when a word is missing. A name counts for more than its folder, and the start of a word for more than its middle. */
function scoreOf(path: string, lower: string, words: readonly string[]): number {
  const nameAt = lower.lastIndexOf("/") + 1;
  let total = 0;
  for (const word of words) {
    const inName = lower.indexOf(word, nameAt);
    const at = inName >= 0 ? inName : lower.indexOf(word);
    if (at < 0) return 0;
    total += (inName >= 0 ? 6 : 1) + (starts(lower, at, path) ? 2 : 0) + (at === nameAt ? 2 : 0);
    if (inName === nameAt && /^(\.|$)/.test(lower.slice(nameAt + word.length))) total += 4;
  }
  return total;
}

/** `lower` has the same paths in lower case, so that a long list stays quick while someone types. */
export function findFiles(
  files: readonly string[],
  lower: readonly string[],
  words: readonly string[],
  about: { marks: Readonly<Record<string, Mark>>; recent: readonly string[] },
): FoundFile[] {
  if (!words.length) return [];
  const found: { path: string; first: boolean; score: number }[] = [];
  const recent = new Set(about.recent);
  files.forEach((path, index) => {
    if (path.endsWith("/")) return;
    const score = scoreOf(path, lower[index], words);
    if (score) found.push({ path, score, first: path in about.marks || recent.has(path) });
  });
  return found
    .sort(
      (a, b) =>
        Number(b.first) - Number(a.first) ||
        b.score - a.score ||
        a.path.length - b.path.length ||
        (a.path < b.path ? -1 : 1),
    )
    .slice(0, MOST)
    .map(({ path }) => ({ path, mark: about.marks[path] ?? null }));
}

export interface Piece {
  text: string;
  hit: boolean;
}

/** A text in pieces, to show which parts of it were typed. */
export function pieces(text: string, words: readonly string[]): Piece[] {
  const lower = text.toLowerCase();
  // Some letters get longer in lower case, and the marks would be off.
  if (lower.length !== text.length) return [{ text, hit: false }];
  const hits = new Array<boolean>(text.length).fill(false);
  for (const word of words) {
    const at = lower.indexOf(word);
    if (at >= 0) hits.fill(true, at, at + word.length);
  }
  const found: Piece[] = [];
  hits.forEach((hit, index) => {
    const last = found.at(-1);
    if (last?.hit === hit) last.text += text[index];
    else found.push({ text: text[index], hit });
  });
  return found;
}

/** Marks a word in the name when it's there, and in the folder only when it isn't. */
export function markedPath(path: string, words: readonly string[]): { name: Piece[]; folder: Piece[] } {
  const name = nameOf(path);
  const missing = words.filter((word) => !name.toLowerCase().includes(word));
  return { name: pieces(name, words), folder: pieces(folderPart(path), missing) };
}

export interface FoundPlace {
  path: string;
  line: number;
  before: string;
  found: string;
  after: string;
}

export interface Searched {
  more: boolean;
  tooBig: number;
}

const counted = (count: number, one: string, many = `${one}s`) =>
  `${count.toLocaleString("en")} ${count === 1 ? one : many}`;

/** What a search inside files came to, or has so far. */
export function placesText(places: readonly FoundPlace[], searched: Searched | null): string {
  const files = new Set(places.map(({ path }) => path)).size;
  const so = `${counted(places.length, "place")} in ${counted(files, "file")}`;
  if (!searched) return places.length ? `${so} so far` : "Looking…";
  if (searched.more) return `The first ${counted(places.length, "place")}. Type more to narrow it down.`;
  const left = searched.tooBig ? `${counted(searched.tooBig, "big file")} left out` : "";
  return [places.length ? so : "Nothing found", left].filter(Boolean).join(" · ");
}
