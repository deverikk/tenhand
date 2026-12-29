import { diffLines } from "diff";
import { relativePath } from "./paths";
import { fileName, folderOf, groupByFolder, isGenerated, type ChangedFile, type FileGroup } from "./review";

export { filesText } from "./review";
import type { ToolCall } from "./ToolCard";
import type { Turn } from "./messages";

export interface TurnFile extends ChangedFile {
  writing: boolean;
}

export interface TurnFiles {
  files: TurnFile[];
  added: number;
  removed: number;
}

/** What Claude Code reports back for an edit, when the message still carries it. */
export interface EditPatch {
  added: number;
  removed: number;
  created: boolean;
}

export const EDIT_TOOLS = new Set(["Edit", "MultiEdit", "Write"]);
const SHOWN = 5;
const SHOWN_WITH_MORE = 4;
const GROUP_PAST = 12;
const BAR_SQUARES = 5;

const text = (value: unknown) => (typeof value === "string" ? value : null);

const lineCount = (value: string) => (value ? value.split(/\r?\n/).length - (/\r?\n$/.test(value) ? 1 : 0) : 0);

function countDiff(before: string, after: string) {
  let added = 0;
  let removed = 0;
  for (const part of diffLines(before, after)) {
    if (part.added) added += part.count ?? 0;
    else if (part.removed) removed += part.count ?? 0;
  }
  return { added, removed };
}

function editPairs(tool: ToolCall): [string, string][] {
  const input = tool.input ?? {};
  if (tool.name === "Edit") {
    const before = text(input.old_string);
    const after = text(input.new_string);
    return before !== null && after !== null ? [[before, after]] : [];
  }
  if (tool.name === "MultiEdit" && Array.isArray(input.edits)) {
    return input.edits.flatMap((edit: Record<string, unknown>) => {
      const before = text(edit?.old_string);
      const after = text(edit?.new_string);
      return before !== null && after !== null ? [[before, after] as [string, string]] : [];
    });
  }
  return [];
}

// A saved transcript keeps no patch, so a rewritten file's removed lines are unknown there.
function measure(tool: ToolCall): EditPatch | { added: null; removed: null; created: false } {
  if (tool.patch) return tool.patch;
  if (tool.name === "Write") {
    const content = text(tool.input?.content) ?? "";
    if (/^File created successfully/.test(tool.output ?? "")) {
      return { added: lineCount(content), removed: 0, created: true };
    }
    return { added: null, removed: null, created: false };
  }
  return editPairs(tool).reduce(
    (sum, [before, after]) => {
      const { added, removed } = countDiff(before, after);
      return { added: sum.added + added, removed: sum.removed + removed, created: false };
    },
    { added: 0, removed: 0, created: false } as EditPatch,
  );
}

const toSlashes = (path: string) => path.replaceAll("\\", "/");

const size = (file: ChangedFile) => (file.added ?? 0) + (file.removed ?? 0);

/** The files a turn's own edits touched, so the list works without git. Failed edits changed nothing. */
export function turnFiles(turn: Pick<Turn, "items" | "status">, cwd: string): TurnFiles {
  const byPath = new Map<string, TurnFile>();
  for (const item of turn.items) {
    if (item.kind !== "tool" || !EDIT_TOOLS.has(item.name) || item.status === "failed" || item.status === "stopped")
      continue;
    const raw = text(item.input?.file_path);
    if (!raw) continue;
    const path = toSlashes(relativePath(raw, cwd));
    const writing = item.status === "running";
    const measured = writing ? { added: 0, removed: 0, created: false } : measure(item);
    const known = byPath.get(path);
    if (!known) {
      byPath.set(path, {
        path,
        oldPath: null,
        status: measured.created ? "A" : "M",
        added: measured.added,
        removed: measured.removed,
        similarity: null,
        writing,
      });
      continue;
    }
    known.writing ||= writing;
    known.added = known.added === null || measured.added === null ? null : known.added + measured.added;
    known.removed = known.removed === null || measured.removed === null ? null : known.removed + measured.removed;
  }
  const files = [...byPath.values()];
  if (turn.status !== "running") files.sort((a, b) => size(b) - size(a));
  return {
    files,
    added: files.reduce((sum, file) => sum + (file.added ?? 0), 0),
    removed: files.reduce((sum, file) => sum + (file.removed ?? 0), 0),
  };
}

export interface FilesLayout {
  rows: TurnFile[];
  hidden: TurnFile[];
}

/** Up to five rows show; past that, four and a "more" row. */
export function filesLayout(files: TurnFile[], expanded: boolean): FilesLayout {
  if (expanded || files.length <= SHOWN) return { rows: files, hidden: [] };
  return { rows: files.slice(0, SHOWN_WITH_MORE), hidden: files.slice(SHOWN_WITH_MORE) };
}

export interface FilesGroups {
  groups: FileGroup[];
  generated: TurnFile[];
}

/** Long lists group by folder, biggest folder first, with lockfiles and generated code set apart. */
export function filesGroups(files: TurnFile[]): FilesGroups | null {
  if (files.length <= GROUP_PAST) return null;
  const generated = files.filter(isGenerated);
  const total = (group: FileGroup) => group.files.reduce((n, f) => n + size(f), 0);
  const groups = groupByFolder(files.filter((file) => !isGenerated(file)))
    .map((group) => ({ ...group, files: group.files.sort((a, b) => size(b) - size(a)) }))
    .sort((a, b) => total(b) - total(a));
  return { groups, generated };
}

export type Square = "a" | "d" | "";

/** Five squares, scaled to the biggest file in the card. */
export function changeBar(added: number | null, removed: number | null, biggest: number): Square[] {
  const total = (added ?? 0) + (removed ?? 0);
  if (!total || biggest <= 0) return Array(BAR_SQUARES).fill("");
  const filled = Math.max(1, Math.round((BAR_SQUARES * total) / biggest));
  const green = Math.round((filled * (added ?? 0)) / total);
  return Array.from({ length: BAR_SQUARES }, (_, i) => (i < green ? "a" : i < filled ? "d" : ""));
}

export const biggestChange = (files: ChangedFile[]) => Math.max(0, ...files.map(size));

export function rowLabel(file: TurnFile): string {
  const folder = folderOf(file.path);
  const where = folder ? ` in ${folder}` : "";
  const counts = file.added === null ? "" : `, ${file.added} added, ${file.removed ?? 0} removed`;
  const created = file.status === "A" ? ", new file" : "";
  return `${fileName(file.path)}${where}${counts}${created}`;
}

export const hiddenPreview = (files: TurnFile[]) => {
  const names = files.slice(0, 3).map((file) => fileName(file.path));
  return files.length > 3 ? `${names.join(", ")}…` : names.join(", ");
};
