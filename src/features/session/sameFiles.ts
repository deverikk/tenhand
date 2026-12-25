import { baseName, comparablePath, relativePath } from "./paths";
import type { Turn } from "./messages";
import { projectKey } from "./projects";
import { runs, type SessionRun } from "./runs";
import { EDIT_TOOLS } from "./turnFiles";

export interface Clash {
  sessionId: string;
  /** The names of the files both change. */
  files: string[];
  /** Both write to the same copy, so one can undo the other. */
  sameFolder: boolean;
}

const isFull = (path: string) => /^([A-Za-z]:|[\\/])/.test(path);

/** Full paths of the files these turns changed or are changing, by how they compare. */
export function changedIn(turns: readonly Turn[], cwd: string): Map<string, string> {
  const paths = new Map<string, string>();
  for (const item of turns.flatMap((turn) => turn.items)) {
    if (item.kind !== "tool" || !EDIT_TOOLS.has(item.name) || item.status === "failed" || item.status === "stopped")
      continue;
    const path = item.input?.file_path;
    if (typeof path !== "string" || !path) continue;
    const full = isFull(path) ? path : `${cwd}\\${path}`;
    paths.set(comparablePath(full), full);
  }
  return paths;
}

type Work = Pick<SessionRun, "turns" | "workingIn" | "folder">;

const cwdOf = (run: Work) => run.workingIn || run.folder || "";

/** The files two sessions both change: in one folder now, or in two copies of a project. */
export function clashOf(mine: Work, other: Work): Omit<Clash, "sessionId"> | null {
  const [here, there] = [cwdOf(mine), cwdOf(other)];
  if (!here || !there) return null;
  const now = (run: Work) => changedIn(run.turns.slice(-1), cwdOf(run));
  const theirs = now(other);
  const shared = [...now(mine)].filter(([key]) => theirs.has(key));
  if (shared.length) return { files: shared.map(([, path]) => baseName(path)), sameFolder: true };
  if (comparablePath(here) === comparablePath(there)) return null;
  if (!projectKey(mine.folder) || projectKey(mine.folder) !== projectKey(other.folder)) return null;
  const inCopy = (run: Work) =>
    [...changedIn(run.turns, cwdOf(run)).values()]
      .map((path) => relativePath(path, cwdOf(run)))
      .filter((path) => !isFull(path));
  const copies = new Set(inCopy(other).map(comparablePath));
  const files = inCopy(mine).filter((path) => copies.has(comparablePath(path)));
  return files.length ? { files: files.map(baseName), sameFolder: false } : null;
}

/** The sessions that work on the same files as this one, while both are working. */
export function clashesOf(sessionId: string): Clash[] {
  const mine = runs.get(sessionId);
  if (!mine || !runs.running(sessionId)) return [];
  return runs.ids().flatMap((id) => {
    if (id === sessionId || !runs.running(id)) return [];
    const clash = clashOf(mine, runs.get(id)!);
    return clash ? [{ sessionId: id, ...clash }] : [];
  });
}

export const clashKey = (clash: Clash) => [clash.sessionId, ...[...clash.files].sort()].join("|");

const NAMED = 3;

function listed(files: readonly string[]) {
  const named = files.length > NAMED ? [...files.slice(0, NAMED - 1), `${files.length - NAMED + 1} more`] : files;
  return named.length < 2 ? named.join("") : `${named.slice(0, -1).join(", ")} and ${named.at(-1)}`;
}

export function clashText(clashes: readonly Clash[], titleOf: (id: string) => string) {
  const files = [...new Set(clashes.flatMap((clash) => clash.files))];
  const risk = clashes.some((clash) => clash.sameFolder)
    ? "Same folder, so one can undo the other's work"
    : "In its own worktree, so the two may not merge cleanly";
  const one = files.length === 1;
  const what = one ? `${files[0]} too` : clashes.length > 1 ? "the same files" : `${files.length} of the same files`;
  const who = clashes.length > 1 ? `${clashes.length} other sessions are` : `“${titleOf(clashes[0].sessionId)}” is`;
  return { title: `${who} changing ${what}`, body: one ? risk : `${listed(files)}. ${risk}` };
}
