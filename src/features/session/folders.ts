const RECENT_KEY = "navarch.session.recentFolders";
const PINNED_KEY = "navarch.session.pinnedFolders";
const SELECTED_KEY = "navarch.session.folder";
export const MAX_RECENT = 6;

const trimSlashes = (path: string) => path.replace(/[\\/]+$/, "");
export const sameFolder = (a: string, b: string) => trimSlashes(a).toLowerCase() === trimSlashes(b).toLowerCase();
export const hasFolder = (folders: string[], path: string) => folders.some((other) => sameFolder(other, path));
export const without = (folders: string[], path: string) => folders.filter((other) => !sameFolder(other, path));

export const folderName = (path: string) => trimSlashes(path).split(/[\\/]/).at(-1) || path;

export function folderParent(path: string, home: string) {
  const parts = trimSlashes(path).split(/[\\/]/);
  if (parts.length < 2) return "";
  const parent = parts.slice(0, -1).join("\\");
  const homeDir = trimSlashes(home);
  const rest = parent.slice(homeDir.length);
  if (homeDir && sameFolder(parent.slice(0, homeDir.length), homeDir) && (!rest || rest.startsWith("\\")))
    return `~${rest}`;
  return parent.endsWith(":") ? `${parent}\\` : parent;
}

function loadList(key: string): string[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(stored) ? stored.filter((path): path is string => typeof path === "string") : [];
  } catch {
    return [];
  }
}

export const loadRecentFolders = () => loadList(RECENT_KEY);
export const loadPinnedFolders = () => loadList(PINNED_KEY);
export const saveRecentFolders = (folders: string[]) => localStorage.setItem(RECENT_KEY, JSON.stringify(folders));
export const savePinnedFolders = (folders: string[]) => localStorage.setItem(PINNED_KEY, JSON.stringify(folders));

export const loadSelectedFolder = (fallback: string) => localStorage.getItem(SELECTED_KEY) ?? fallback;
export const saveSelectedFolder = (path: string) => localStorage.setItem(SELECTED_KEY, path);
