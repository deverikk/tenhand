import { createEffect, createRoot, createSignal } from "solid-js";
import {
  hasFolder,
  loadPinnedFolders,
  loadRecentFolders,
  loadSelectedFolder,
  MAX_RECENT,
  savePinnedFolders,
  saveRecentFolders,
  saveSelectedFolder,
  without,
} from "./folders";

const ALL_KEY = "tenhand.session.allProjects";

export const currentProject = createRoot(() => {
  const [folder, setFolder] = createSignal(loadSelectedFolder(loadPinnedFolders()[0] ?? loadRecentFolders()[0] ?? ""));
  const [all, setAll] = createSignal(localStorage.getItem(ALL_KEY) === "true");
  createEffect(() => saveSelectedFolder(folder()));
  createEffect(() => localStorage.setItem(ALL_KEY, String(all())));
  return { folder, set: setFolder, all, setAll };
});

export function createFolderState() {
  const [pinned, setPinned] = createSignal(loadPinnedFolders());
  const [recent, setRecent] = createSignal(loadRecentFolders());
  const { folder, set: setFolder } = currentProject;
  createEffect(() => savePinnedFolders(pinned()));
  createEffect(() => saveRecentFolders(recent()));

  const toFrontOfRecent = (path: string) =>
    setRecent((folders) => [path, ...without(folders, path)].slice(0, MAX_RECENT));
  const remember = (path: string) => {
    if (!hasFolder(pinned(), path)) toFrontOfRecent(path);
  };

  return {
    folder,
    pinned,
    recent,
    select(path: string) {
      setFolder(path);
      remember(path);
    },
    remember,
    clear: () => setFolder(""),
    forget(paths: string[]) {
      const keep = (folders: string[]) => folders.filter((other) => !hasFolder(paths, other));
      setPinned(keep);
      setRecent(keep);
      if (hasFolder(paths, folder())) setFolder("");
    },
    togglePin(path: string) {
      if (hasFolder(pinned(), path)) {
        setPinned((folders) => without(folders, path));
        toFrontOfRecent(path);
      } else {
        setPinned((folders) => [...folders, path]);
        setRecent((folders) => without(folders, path));
      }
    },
    clearRecent: () => setRecent([]),
  };
}
