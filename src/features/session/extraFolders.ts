import { hasFolder } from "./folders";
import { isWithin, samePath, splitPath } from "./paths";

export interface FolderProblem {
  title: string;
  body: string;
}

const isDrive = (path: string) => splitPath(path).length < 2 || /^[\\/]{2}[^\\/]+[\\/]+[^\\/]+[\\/]*$/.test(path);

/** Why a session can't be given this folder. */
export function folderProblem(path: string, own: string, given: string[], home: string): FolderProblem | null {
  if (isDrive(path)) return { title: "That's a whole drive", body: `Pick a folder inside ${path} instead.` };
  if (home && isWithin(home, path)) {
    return { title: "That's everything you have", body: "Pick a folder inside your user folder instead." };
  }
  if (own && isWithin(path, own))
    return { title: "Claude can already use that folder", body: "It's part of this session." };
  if (hasFolder(given, path) || given.some((folder) => isWithin(path, folder))) {
    return { title: "Claude can already use that folder", body: "It's one of the folders you added." };
  }
  return null;
}

interface Working {
  id: string;
  running: boolean;
  places: (string | null)[];
}

/** Whether a session other than this one works in the folder right now. */
export const usedElsewhere = (path: string, sessionId: string, sessions: Working[]) =>
  sessions.some(
    ({ id, running, places }) =>
      id !== sessionId && running && places.some((place) => !!place && samePath(place, path)),
  );

export const foldersLabel = (added: number) => `${added + 1} folders`;

/** Said once, when a session gets its first extra folder. */
export const firstFolderNote = (inWorktree: boolean) =>
  inWorktree
    ? "Changes to extra folders don't go through this session's worktree. Claude edits the real files there, and Rewind and Review don't cover them."
    : "Claude edits the real files there, and Rewind and Review don't cover them.";
