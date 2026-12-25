import { isPartial, partsToCommit, wholeText, type Picks } from "./commitParts";
import { fileName, folderOf, groupByFolder, type ChangedFile, type FileStatus } from "./review";

export interface PendingFile {
  path: string;
  oldPath: string | null;
  status: FileStatus;
  added: number | null;
  removed: number | null;
  stamp: string;
  older: boolean;
}

export type Mark = "new" | "changed";

export interface Choice {
  files: PendingFile[];
  ticked: ReadonlySet<string>;
  marks: ReadonlyMap<string, Mark>;
  /** The changes in files that were opened, null for one that only goes in whole. */
  parts: ReadonlyMap<string, Picks | null>;
}

const SECRET_NAMES = new Set([
  ".npmrc",
  ".netrc",
  "_netrc",
  ".pypirc",
  ".pgpass",
  ".htpasswd",
  ".git-credentials",
  "credentials",
  "credentials.json",
  "secrets.json",
  "secrets.yml",
  "secrets.yaml",
  "secrets.toml",
]);
const SECRET_PATTERNS = [
  /^\.env(\..+)?$/,
  /\.env$/,
  /\.(pem|key|p12|pfx|jks|keystore|ppk|kdbx)$/,
  /^id_(rsa|dsa|ecdsa|ed25519)(_sk)?$/,
  /^(service[-_]?account|client[-_]secret).*\.json$/,
];
const HARMLESS = /\.(example|sample|template|dist|defaults?)$/;

const nameHoldsSecrets = (path: string) => {
  const name = fileName(path).toLowerCase();
  if (HARMLESS.test(name)) return false;
  return SECRET_NAMES.has(name) || SECRET_PATTERNS.some((pattern) => pattern.test(name));
};

/** Deleting such a file gives nothing away, so only what a commit would add counts. */
export const mayHoldSecrets = (file: PendingFile) => file.status !== "D" && nameHoldsSecrets(file.path);

const sides = (file: PendingFile) => (file.oldPath ? [file.path, file.oldPath] : [file.path]);

export function startsTicked(file: PendingFile, never: ReadonlySet<string>, only?: ReadonlySet<string>): boolean {
  return !file.older && !mayHoldSecrets(file) && !never.has(file.path) && (!only || only.has(file.path));
}

export function firstChoice(files: PendingFile[], never: ReadonlySet<string>, only?: ReadonlySet<string>): Choice {
  const ticked = files.filter((file) => startsTicked(file, never, only)).map((file) => file.path);
  return { files, ticked: new Set(ticked), marks: new Map(), parts: new Map() };
}

/** Brings in what changed on disk since the last look, without ever ticking anything new. */
export function nextChoice(before: Choice, files: PendingFile[]): Choice {
  const known = new Map<string, { file: PendingFile; ticked: boolean }>();
  for (const file of before.files)
    for (const side of sides(file)) known.set(side, { file, ticked: before.ticked.has(file.path) });

  const ticked = new Set<string>();
  const marks = new Map<string, Mark>();
  const next = files.map((file) => {
    const was = sides(file).map((side) => known.get(side));
    const earlier = known.get(file.path)?.file;
    if (was.every((side) => side?.ticked)) ticked.add(file.path);
    const same = earlier?.path === file.path && earlier.stamp === file.stamp && earlier.status === file.status;
    if (was.some((side) => !side)) marks.set(file.path, "new");
    else if (!same) marks.set(file.path, before.marks.get(file.path) ?? "changed");
    else if (before.marks.has(file.path)) marks.set(file.path, before.marks.get(file.path)!);
    return { ...file, older: same && earlier.older };
  });
  const listed = new Set(files.map((file) => file.path));
  const parts = new Map(
    [...before.parts].filter(([path, picks]) => listed.has(path) && (!picks?.on.size || ticked.has(path))),
  );
  return { files: next, ticked, marks, parts };
}

export function withTicks(choice: Choice, paths: string[], on: boolean): Choice {
  const ticked = new Set(choice.ticked);
  const parts = new Map(choice.parts);
  for (const path of paths) {
    if (on) ticked.add(path);
    else ticked.delete(path);
    const picks = parts.get(path);
    if (picks) parts.set(path, { ...picks, on: new Set(on ? picks.changes : []) });
  }
  return { ...choice, ticked, parts };
}

/** Git sees a rename as one file gone and one added, so both paths have to go in. */
export const pathsToCommit = (choice: Choice) =>
  choice.files.filter((file) => choice.ticked.has(file.path)).flatMap(sides);

export type TickState = "true" | "false" | "mixed";

export function tickState(paths: string[], { ticked, parts }: Pick<Choice, "ticked" | "parts">): TickState {
  if (paths.some((path) => isPartial(parts.get(path)))) return "mixed";
  const count = paths.filter((path) => ticked.has(path)).length;
  if (!count) return "false";
  return count === paths.length ? "true" : "mixed";
}

export function tagFor(file: PendingFile, mark: Mark | undefined, never: ReadonlySet<string>): string | null {
  if (mark) return mark === "new" ? "New just now" : "Changed just now";
  if (never.has(file.path)) return "Never included";
  if (mayHoldSecrets(file)) return "May hold secrets";
  if (file.older) return "Older than this session";
  if (file.status === "A") return "New";
  if (file.status === "D") return "Deleted";
  if (file.status === "R") return "Renamed";
  return null;
}

export const placeText = (file: PendingFile, grouped: boolean) =>
  file.oldPath
    ? `from ${folderOf(file.oldPath) === folderOf(file.path) ? fileName(file.oldPath) : file.oldPath}`
    : (file.status !== "D" && wholeText(file)) || (grouped ? "" : folderOf(file.path));

const GROUP_ABOVE = 8;

export interface Group {
  folder: string | null;
  paths: string[];
}

export function listGroups(files: PendingFile[]): Group[] {
  if (files.length <= GROUP_ABOVE) return [{ folder: null, paths: files.map((file) => file.path) }];
  const changed = files.map((file): ChangedFile => ({ ...file, similarity: null }));
  return groupByFolder(changed).map(({ folder, files: inside }) => ({
    folder,
    paths: inside.map((file) => file.path),
  }));
}

/** What is ticked, as text to compare with what was ticked earlier. */
export const tickedKeys = (choice: Choice): string[] => {
  const some = new Map(partsToCommit(choice).map((picked) => [picked.path, picked.parts.join()]));
  return choice.files
    .filter((file) => choice.ticked.has(file.path))
    .map((file) => (some.has(file.path) ? `${file.path}\0${some.get(file.path)}` : file.path));
};

export const sameFiles = (a: readonly string[], b: readonly string[]) => {
  const all = new Set(a);
  return all.size === b.length && b.every((path) => all.has(path));
};

export function draftedText(drafted: number, ticked: number): string {
  const files = `Drafted for ${drafted} ${drafted === 1 ? "file" : "files"}`;
  return drafted === ticked
    ? `${files}, others are ticked`
    : `${files}, ${ticked} ${ticked === 1 ? "is" : "are"} ticked`;
}

const NEVER_KEY = "tenhand.neverCommit";

function readNever(): Record<string, string[]> {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(NEVER_KEY) ?? "{}");
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    return Object.fromEntries(
      Object.entries(value)
        .filter((entry): entry is [string, unknown[]] => Array.isArray(entry[1]))
        .map(([project, paths]) => [project, paths.filter((path) => typeof path === "string")]),
    );
  } catch {
    return {};
  }
}

const projectKey = (project: string) => project.replaceAll("\\", "/").toLowerCase();

export const neverIncluded = (project: string): Set<string> => new Set(readNever()[projectKey(project)]);

export function setNeverIncluded(project: string, paths: string[], never: boolean): Set<string> {
  const all = readNever();
  const next = new Set(all[projectKey(project)]);
  for (const path of paths) {
    if (never) next.add(path);
    else next.delete(path);
  }
  localStorage.setItem(NEVER_KEY, JSON.stringify({ ...all, [projectKey(project)]: [...next] }));
  return next;
}
