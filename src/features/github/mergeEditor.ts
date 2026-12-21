/** Keep in step with MARKER_SIZE in merge_editor.rs. */
const MARKER = 23;
const OPEN = `${"<".repeat(MARKER)} `;
const BASE = `${"|".repeat(MARKER)} `;
const SPLIT = "=".repeat(MARKER);
const CLOSE = `${">".repeat(MARKER)} `;

export interface Sides {
  base: string | null;
  ours: string | null;
  theirs: string | null;
  merged: string | null;
  worktree: string | null;
  binary: boolean;
}

export interface EditorFile {
  path: string;
  kind: string;
  open: boolean;
}

export interface MergeFiles {
  files: EditorFile[];
  clean: string[];
}

export type Segment = { kind: "same"; text: string } | { kind: "conflict"; ours: string; base: string; theirs: string };

export type How = "yours" | "main" | "both" | "claude" | "edited";
export type Choice = { how: How; text: string } | null;

/** Splits text into lines that keep their line endings, so joining them gives the text back exactly. */
export function linesOf(text: string): string[] {
  return text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
}

const isMarker = (line: string, marker: string) =>
  marker.endsWith(" ") ? line.startsWith(marker) : line.replace(/\r?\n$/, "") === marker;

/** Reads git's diff3-style merge into the parts both sides agree on and the conflicts between them. */
export function parseMerged(merged: string): Segment[] {
  const segments: Segment[] = [];
  let same = "";
  let part: "ours" | "base" | "theirs" | null = null;
  let conflict = { ours: "", base: "", theirs: "" };
  for (const line of linesOf(merged)) {
    if (part === null && isMarker(line, OPEN)) {
      if (same) segments.push({ kind: "same", text: same });
      same = "";
      part = "ours";
      conflict = { ours: "", base: "", theirs: "" };
    } else if (part === "ours" && isMarker(line, BASE)) part = "base";
    else if ((part === "ours" || part === "base") && isMarker(line, SPLIT)) part = "theirs";
    else if (part === "theirs" && isMarker(line, CLOSE)) {
      segments.push({ kind: "conflict", ...conflict });
      part = null;
    } else if (part) conflict[part] += line;
    else same += line;
  }
  if (same) segments.push({ kind: "same", text: same });
  return segments;
}

export const conflictsOf = (segments: Segment[]) =>
  segments.filter((segment): segment is Extract<Segment, { kind: "conflict" }> => segment.kind === "conflict");

const ensureEnd = (text: string) => (text && !text.endsWith("\n") ? `${text}\n` : text);

export function take(conflict: Extract<Segment, { kind: "conflict" }>, how: "yours" | "main" | "both"): string {
  if (how === "yours") return conflict.ours;
  if (how === "main") return conflict.theirs;
  return ensureEnd(conflict.ours) + conflict.theirs;
}

/** The file as it would be committed, or null while a conflict is still open. */
export function resultOf(segments: Segment[], choices: Choice[]): string | null {
  let out = "";
  let index = 0;
  for (const segment of segments) {
    if (segment.kind === "same") out += segment.text;
    else {
      const choice = choices[index++];
      if (!choice) return null;
      out += choice.text;
    }
  }
  return out;
}

const hasGitMarkers = (text: string) => /^(<{7} |={7}\r?$|>{7} )/m.test(text);

/**
 * Finds how someone else resolved each conflict in the worktree copy of the file, using the parts both sides agree
 * on as anchors. A conflict that still has git's markers, or whose surroundings were changed, has no proposal.
 */
export function proposalsFrom(segments: Segment[], worktree: string | null): (string | null)[] {
  const found: (string | null)[] = conflictsOf(segments).map(() => null);
  if (worktree === null) return found;
  const lf = !segments.some((segment) => segment.kind === "same" && segment.text.includes("\r\n"));
  const text = lf ? worktree.replace(/\r\n/g, "\n") : worktree;
  let at = 0;
  let index = 0;
  let pending = false;
  for (const segment of segments) {
    if (segment.kind === "conflict") {
      pending = true;
      continue;
    }
    const next = text.indexOf(segment.text, at);
    if (next < 0 || (!pending && next !== at)) return found;
    if (pending) found[index++] = text.slice(at, next);
    pending = false;
    at = next + segment.text.length;
  }
  if (pending) found[index] = text.slice(at);
  return found.map((value) => (value !== null && hasGitMarkers(value) ? null : value));
}

/** Where each conflict's lines start (counting from 1) in one side's whole file, found in order. */
export function locate(sideText: string, blocks: string[]): number[] {
  const starts: number[] = [];
  let at = 0;
  for (const block of blocks) {
    const found = block ? sideText.indexOf(block, at) : -1;
    const index = found >= 0 ? found : at;
    starts.push(sideText.slice(0, index).split("\n").length);
    if (found >= 0) at = found + block.length;
  }
  return starts;
}

export const fileKindLabel = (kind: string) =>
  kind === "modify/delete" ? "deleted on one side" : kind.includes("rename") ? "renamed on one side" : "";
