import type { Choice, PendingFile } from "./commitFiles";
import { fileName } from "./review";

/** One stretch of lines as git finds it. */
export interface Part {
  line: number;
  heading: string;
  /** The unchanged lines since the part before, when they are close together. */
  between: string[] | null;
  removed: string[];
  added: string[];
}

export interface FileParts {
  seen: string;
  parts: Part[];
}

/** What gets one box: parts close together, until they are split. */
export interface Change {
  /** Places in the file's list of parts. */
  at: number[];
}

export interface Picks extends FileParts {
  changes: Change[];
  on: ReadonlySet<Change>;
  /** What the file holds now, when that no longer fits the ticks. Null once it only goes in whole. */
  newer?: FileParts | null;
}

export interface PickedParts {
  path: string;
  seen: string;
  parts: number[];
}

/** Files that only go in whole are told apart here without reading them. */
export const canPick = (file: PendingFile) => file.status === "M" && file.added !== null;

const PICTURE = /\.(png|jpe?g|gif|webp|bmp|ico|avif|tiff?)$/i;

export function wholeText(file: PendingFile): string | null {
  if (file.added !== null) return null;
  return `${PICTURE.test(file.path) ? "Picture" : "Not text"}, whole file only`;
}

export function wholeNote(file: PendingFile): string {
  if (file.status === "A") return "A new file goes in whole.";
  if (file.status === "D") return "A deleted file goes in whole.";
  if (file.status === "R") return "A renamed file goes in whole.";
  return "This file only goes in whole.";
}

export function picksFrom(found: FileParts, on: boolean): Picks {
  const changes: Change[] = [];
  found.parts.forEach((part, index) => {
    if (part.between && changes.length) changes[changes.length - 1].at.push(index);
    else changes.push({ at: [index] });
  });
  return { ...found, changes, on: new Set(on ? changes : []) };
}

export const isPartial = (picks: Picks | null | undefined): picks is Picks =>
  !!picks && picks.on.size > 0 && picks.on.size < picks.changes.length;

const withPicks = (choice: Choice, path: string, picks: Picks | null): Choice => {
  const ticked = new Set(choice.ticked);
  if (picks?.on.size) ticked.add(path);
  else if (picks) ticked.delete(path);
  return { ...choice, ticked, parts: new Map(choice.parts).set(path, picks) };
};

/** Never moves a tick by itself: while only some changes are ticked, what is new waits in `newer`. */
export function foundParts(choice: Choice, path: string, found: FileParts | null): Choice {
  if (!choice.files.some((file) => file.path === path)) return choice;
  const picks = choice.parts.get(path);
  if (picks && picks.seen === found?.seen) {
    return picks.newer === undefined ? choice : withPicks(choice, path, { ...picks, newer: undefined });
  }
  if (picks === null && !found) return choice;
  if (isPartial(picks)) {
    const known = picks.newer !== undefined && picks.newer?.seen === found?.seen;
    return known ? choice : withPicks(choice, path, { ...picks, newer: found });
  }
  return withPicks(choice, path, found && picksFrom(found, choice.ticked.has(path)));
}

export function withChange(choice: Choice, path: string, change: Change, on: boolean): Choice {
  const picks = choice.parts.get(path);
  if (!picks) return choice;
  const next = new Set(picks.on);
  if (on) next.add(change);
  else next.delete(change);
  return withPicks(choice, path, { ...picks, on: next });
}

function split(picks: Picks, change: Change): Picks {
  const pieces = change.at.map((index): Change => ({ at: [index] }));
  const on = new Set(picks.on);
  if (on.delete(change)) for (const piece of pieces) on.add(piece);
  return { ...picks, changes: picks.changes.flatMap((one) => (one === change ? pieces : [one])), on };
}

export function splitChange(choice: Choice, path: string, change: Change): Choice {
  const picks = choice.parts.get(path);
  return picks ? withPicks(choice, path, split(picks, change)) : choice;
}

const linesOf = (part: Part) => JSON.stringify([part.removed, part.added]);

/** Lines that are there a different number of times than before can't be told apart, so they lose their tick. */
function stillTicked(before: Picks, now: FileParts): Set<number> {
  const places = (parts: Part[]) => {
    const found = new Map<string, number[]>();
    parts.forEach((part, index) => found.set(linesOf(part), [...(found.get(linesOf(part)) ?? []), index]));
    return found;
  };
  const old = new Set([...before.on].flatMap((change) => change.at));
  const earlier = places(before.parts);
  const kept = new Set<number>();
  for (const [lines, indexes] of places(now.parts)) {
    const was = earlier.get(lines);
    if (was?.length !== indexes.length) continue;
    indexes.forEach((index, nth) => old.has(was[nth]) && kept.add(index));
  }
  return kept;
}

export function lookAgain(choice: Choice): Choice {
  let next = choice;
  for (const path of movedFiles(choice)) {
    const picks = choice.parts.get(path)!;
    const now = picks.newer;
    if (!now) {
      const ticked = new Set(next.ticked);
      ticked.delete(path);
      next = { ...next, ticked, parts: new Map(next.parts).set(path, null) };
      continue;
    }
    const kept = stillTicked(picks, now);
    let fresh = picksFrom(now, false);
    for (const change of fresh.changes) {
      const count = change.at.filter((index) => kept.has(index)).length;
      if (count && count < change.at.length) fresh = split(fresh, change);
    }
    const on = new Set(fresh.changes.filter((change) => change.at.every((index) => kept.has(index))));
    next = withPicks(next, path, { ...fresh, on });
  }
  return next;
}

export const partialFiles = (choice: Choice): string[] =>
  choice.files.map((file) => file.path).filter((path) => isPartial(choice.parts.get(path)));

export const movedFiles = (choice: Choice): string[] =>
  partialFiles(choice).filter((path) => choice.parts.get(path)!.newer !== undefined);

export const partsToCommit = (choice: Choice): PickedParts[] =>
  partialFiles(choice).map((path) => {
    const picks = choice.parts.get(path)!;
    return { path, seen: picks.seen, parts: [...picks.on].flatMap((change) => change.at).sort((a, b) => a - b) };
  });

export interface Going {
  /** Files going in whole. */
  whole: number;
  changes: number;
  /** Changes staying behind in files that go in partly. */
  left: number;
  leftIn: string[];
}

export function going(choice: Choice): Going {
  const leftIn = partialFiles(choice);
  const picks = leftIn.map((path) => choice.parts.get(path)!);
  const changes = picks.reduce((sum, one) => sum + one.on.size, 0);
  return {
    whole: choice.ticked.size - leftIn.length,
    changes,
    left: picks.reduce((sum, one) => sum + one.changes.length, 0) - changes,
    leftIn,
  };
}

export function countsOf(file: PendingFile, picks: Picks | null | undefined): { added: number; removed: number } {
  if (!isPartial(picks)) return { added: file.added ?? 0, removed: file.removed ?? 0 };
  const parts = [...picks.on].flatMap((change) => change.at.map((index) => picks.parts[index]));
  return {
    added: parts.reduce((sum, part) => sum + part.added.length, 0),
    removed: parts.reduce((sum, part) => sum + part.removed.length, 0),
  };
}

export const changesText = (count: number) => `${count} ${count === 1 ? "change" : "changes"}`;

export const pickedText = (picks: Picks) => `${picks.on.size} of ${changesText(picks.changes.length)}`;

export const behindText = (left: number) => `${changesText(left)} ${left === 1 ? "stays" : "stay"} behind`;

export const leftText = ({ left, leftIn }: Pick<Going, "left" | "leftIn">) =>
  `${changesText(left)} left in ${leftIn.length === 1 ? fileName(leftIn[0]) : `${leftIn.length} files`}`;

const NAMED = /\b(?:function\*?|class|interface|struct|enum|trait|impl|mod|fn|def|type|const|let|var)\s+([\w$]+)/;
const CALL = /^\s*(?:<[^()]*>)?\(/;
const CALLED = /(?!(?:if|for|while|switch|return)\b)\b([\w$]+)\s*\(/;
const IMPORT = /^\s*(import|use|from|#include|using|require)\b/;
const MAX_PLACE = 40;

function nameIn(line: string): string {
  const named = NAMED.exec(line);
  if (named) return CALL.test(line.slice(named.index + named[0].length)) ? `${named[1]}()` : named[1];
  const called = CALLED.exec(line)?.[1];
  const name = called ? `${called}()` : line.trim();
  return name.length > MAX_PLACE ? `${name.slice(0, MAX_PLACE)}…` : name;
}

export function placeOf(picks: FileParts, change: Change): string {
  const parts = change.at.map((index) => picks.parts[index]);
  const lines = parts.flatMap((part) => [...part.removed, ...part.added]).filter((line) => line.trim());
  const where = `Line ${parts[0].line}`;
  if (lines.length && lines.every((line) => IMPORT.test(line))) return `${where}, imports`;
  // Code that starts at the margin is outside the function git names, which is the one before it.
  const own = lines[0] && /^\S/.test(lines[0]);
  if (own) return NAMED.test(lines[0]) ? `${where}, ${nameIn(lines[0])}` : where;
  return parts[0].heading ? `${where}, ${nameIn(parts[0].heading)}` : where;
}

export interface Row {
  kind: "same" | "removed" | "added";
  text: string;
}

export function rowsOf(picks: FileParts, change: Change): Row[] {
  return change.at.flatMap((index, nth) => {
    const { between, removed, added } = picks.parts[index];
    const rows = (kind: Row["kind"], lines: string[]) => lines.map((text): Row => ({ kind, text }));
    return [...rows("same", nth ? (between ?? []) : []), ...rows("removed", removed), ...rows("added", added)];
  });
}

/** Such lines look the same twice, so the row has to say what differs. */
export const onlyEndings = (picks: FileParts, change: Change) =>
  change.at.every((index) => {
    const { removed, added } = picks.parts[index];
    return removed.length === added.length && removed.every((line, nth) => line === added[nth]);
  });
