import { isPictureMode, type PictureMode } from "./comparePictures";

export type FileStatus = "A" | "M" | "D" | "R";

export interface ChangedFile {
  path: string;
  oldPath: string | null;
  status: FileStatus;
  added: number | null;
  removed: number | null;
  similarity: number | null;
}

export interface Changes {
  base: string | null;
  commit: string;
  branch: string | null;
  files: ChangedFile[];
}

export interface FileVersions {
  before: string | null;
  after: string | null;
  binary: boolean;
  tooBig: boolean;
}

export interface FileGroup {
  folder: string;
  files: ChangedFile[];
}

const LOCK_FILES = new Set([
  "package-lock.json",
  "npm-shrinkwrap.json",
  "yarn.lock",
  "pnpm-lock.yaml",
  "bun.lockb",
  "bun.lock",
  "cargo.lock",
  "composer.lock",
  "gemfile.lock",
  "poetry.lock",
  "pipfile.lock",
  "uv.lock",
  "go.sum",
  "flake.lock",
  "packages.lock.json",
]);
const GENERATED = /\.(min\.(js|css)|map|snap)$/i;
const IMAGE = /\.(png|jpe?g|gif|webp|bmp|ico|avif|svgz|heic|heif|tiff?)$/i;

export const fileName = (path: string) => path.split("/").at(-1) ?? path;

export const folderOf = (path: string) => path.split("/").slice(0, -1).join("/");

export const isGenerated = (file: ChangedFile) =>
  LOCK_FILES.has(fileName(file.path).toLowerCase()) || GENERATED.test(file.path);

export function groupByFolder(files: ChangedFile[]): FileGroup[] {
  const groups = new Map<string, ChangedFile[]>();
  for (const file of files) {
    const folder = folderOf(file.path);
    groups.set(folder, [...(groups.get(folder) ?? []), file]);
  }
  return [...groups]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([folder, list]) => ({
      folder,
      files: list.sort((a, b) => fileName(a.path).localeCompare(fileName(b.path))),
    }));
}

export function totals(files: ChangedFile[]) {
  return files.reduce(
    (sum, file) => ({ added: sum.added + (file.added ?? 0), removed: sum.removed + (file.removed ?? 0) }),
    { added: 0, removed: 0 },
  );
}

export const isBinary = (file: ChangedFile) => file.added === null;

export const binaryLabel = (file: ChangedFile) => (IMAGE.test(file.path) ? "image" : "binary");

const STATUS_WORD: Record<FileStatus, string> = { A: "Added", M: "Changed", D: "Deleted", R: "Renamed" };

export function fileTip(file: ChangedFile): string {
  if (file.status === "R" && file.oldPath) {
    const same = file.similarity !== null ? ` · ${file.similarity}% same` : "";
    return `${file.path}\nRenamed from ${file.oldPath}${same}`;
  }
  return `${file.path}\n${STATUS_WORD[file.status]}`;
}

export const comparedText = (changes: Changes) =>
  changes.base ? `compared to ${changes.base}` : "compared to the last commit";

export const filesText = (n: number) => `${n} ${n === 1 ? "file" : "files"}`;

export function matchesFilter(file: ChangedFile, filter: string): boolean {
  const words = filter.toLowerCase().split(/\s+/).filter(Boolean);
  const path = file.path.toLowerCase();
  return words.every((word) => path.includes(word));
}

const viewed = new Map<string, Set<string>>();

/** Viewed marks last until the app closes; a file that changes again loses its mark. */
export function viewedFiles(place: string, files: ChangedFile[]): Set<string> {
  const marks = viewed.get(place);
  if (!marks) return new Set();
  const current = new Set(files.map(fileKey));
  for (const key of marks) if (!current.has(key)) marks.delete(key);
  return new Set(marks);
}

export function setViewed(place: string, file: ChangedFile, on: boolean) {
  const marks = viewed.get(place) ?? new Set<string>();
  if (on) marks.add(fileKey(file));
  else marks.delete(fileKey(file));
  viewed.set(place, marks);
}

export const fileKey = (file: ChangedFile) => `${file.path}|${file.status}|${file.added}|${file.removed}`;

export type DiffLayout = "split" | "unified";

/** Below this pane width, side-by-side columns get too narrow to read. */
export const SPLIT_MIN_WIDTH = 900;

const LARGE_CHANGE = 1500;

export type DiffHold = { kind: "large"; lines: number } | { kind: "whitespace" };

const squeeze = (text: string | null) => (text ?? "").replace(/\s+/g, "");

export function diffHold(file: ChangedFile, versions: FileVersions): DiffHold | null {
  const lines = (file.added ?? 0) + (file.removed ?? 0);
  if (lines > LARGE_CHANGE) return { kind: "large", lines };
  const { before, after } = versions;
  if (before !== null && after !== null && before !== after && squeeze(before) === squeeze(after))
    return { kind: "whitespace" };
  return null;
}

export interface ReviewSettings {
  layout: DiffLayout;
  pictures: PictureMode;
}

export function parseReviewSettings(raw: string | null): ReviewSettings {
  let value: { layout?: unknown; pictures?: unknown } = {};
  try {
    value = { ...(JSON.parse(raw ?? "{}") as object) };
  } catch {
    // Falls back to the defaults below.
  }
  return {
    layout: value.layout === "unified" ? "unified" : "split",
    pictures: isPictureMode(value.pictures) ? value.pictures : "side",
  };
}
