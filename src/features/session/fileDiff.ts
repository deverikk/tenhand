import { structuredPatch } from "diff";
import type { PermissionRequest } from "./protocol";

export interface DiffLine {
  kind: "add" | "remove" | "context";
  text: string;
  oldLine?: number;
  newLine?: number;
}

export interface FileDiff {
  hunks: DiffLine[][];
  added: number;
  removed: number;
  newFile: boolean;
  numbered: boolean;
}

interface Edit {
  old_string: string;
  new_string: string;
  replace_all?: boolean;
}

const CONTEXT = 3;

const isEdit = (value: unknown): value is Edit =>
  typeof value === "object" &&
  value !== null &&
  typeof (value as Edit).old_string === "string" &&
  typeof (value as Edit).new_string === "string";

function editsOf(request: PermissionRequest): Edit[] {
  const { input, toolName } = request;
  if (toolName === "Edit") return isEdit(input) ? [input] : [];
  if (toolName === "MultiEdit" && Array.isArray(input.edits)) return input.edits.filter(isEdit);
  return [];
}

function applyEdits(content: string, edits: Edit[]): string | null {
  let result = content;
  for (const edit of edits) {
    const at = result.indexOf(edit.old_string);
    if (at < 0 || !edit.old_string) return null;
    result = edit.replace_all
      ? result.split(edit.old_string).join(edit.new_string)
      : result.slice(0, at) + edit.new_string + result.slice(at + edit.old_string.length);
  }
  return result;
}

function hunks(before: string, after: string): DiffLine[][] {
  return structuredPatch("", "", before, after, undefined, undefined, { context: CONTEXT }).hunks.map((hunk) => {
    let oldLine = hunk.oldStart;
    let newLine = hunk.newStart;
    const lines: DiffLine[] = [];
    for (const line of hunk.lines) {
      const text = line.slice(1);
      if (line.startsWith("+")) lines.push({ kind: "add", text, newLine: newLine++ });
      else if (line.startsWith("-")) lines.push({ kind: "remove", text, oldLine: oldLine++ });
      else if (line.startsWith(" ")) lines.push({ kind: "context", text, oldLine: oldLine++, newLine: newLine++ });
    }
    return lines;
  });
}

function summarize(all: DiffLine[][], newFile: boolean, numbered: boolean): FileDiff {
  const lines = all.flat();
  return {
    hunks: all,
    added: lines.filter((line) => line.kind === "add").length,
    removed: lines.filter((line) => line.kind === "remove").length,
    newFile,
    numbered,
  };
}

export function fileDiff(request: PermissionRequest): FileDiff | null {
  const { input, toolName, fileContent } = request;

  if (toolName === "Write") {
    if (typeof input.content !== "string") return null;
    return summarize(hunks(fileContent ?? "", input.content), fileContent === null, fileContent !== undefined);
  }

  const edits = editsOf(request);
  if (!edits.length) return null;
  if (typeof fileContent === "string") {
    const after = applyEdits(fileContent, edits);
    if (after !== null) return summarize(hunks(fileContent, after), false, true);
  }
  return summarize(
    edits.flatMap((edit) => hunks(edit.old_string, edit.new_string)),
    false,
    false,
  );
}

export function textDiff(before: string | null, after: string | null): FileDiff {
  return summarize(hunks(before ?? "", after ?? ""), before === null, true);
}
