import { isWithin, relativePath, samePath, splitPath } from "./paths";

const RECENT_KEY = "navarch.session.recentFolders";
const PINNED_KEY = "navarch.session.pinnedFolders";
const SELECTED_KEY = "navarch.session.folder";
export const MAX_RECENT = 6;

export const hasFolder = (folders: string[], path: string) => folders.some((other) => samePath(other, path));
export const without = (folders: string[], path: string) => folders.filter((other) => !samePath(other, path));

export function shortPath(path: string, home: string) {
  if (!isWithin(path, home)) return path;
  const rest = relativePath(path, home);
  return rest === "." ? "~" : `~\\${rest}`;
}

export function folderParent(path: string, home: string) {
  const parts = splitPath(path);
  if (parts.length < 2) return "";
  const parent = parts.slice(0, -1).join("\\");
  return parent.endsWith(":") ? `${parent}\\` : shortPath(parent, home);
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
