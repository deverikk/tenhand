import { createRoot, createSignal } from "solid-js";

export interface FileIconSet {
  key: string;
  title: string;
  /** The extension it comes from. */
  from: string;
  /** Where its pictures are. */
  base: string;
  file: string | null;
  folder: string | null;
  folderOpen: string | null;
  /** By name, name ending or folder name, all in small letters. */
  names: Record<string, string>;
  extensions: Record<string, string>;
  folders: Record<string, string>;
}

export const [fileIconSets, setFileIconSets] = createRoot(() => createSignal<FileIconSet[]>([]));
export const [fileIcons, setFileIcons] = createRoot(() => createSignal<FileIconSet | null>(null));

const own = (from: Record<string, string>, key: string) => (Object.hasOwn(from, key) ? from[key] : undefined);

/** The picture for a path in a set. The longest ending wins, so `a.test.ts` can differ from `a.ts`. */
export function pictureFor(set: FileIconSet, path: string, folder?: "open" | "closed"): string | null {
  const name = path
    .replace(/[\\/]+$/, "")
    .split(/[\\/]/)
    .at(-1)!
    .toLowerCase();
  if (folder) return own(set.folders, name) ?? (folder === "open" ? set.folderOpen : null) ?? set.folder;
  const named = own(set.names, name);
  if (named) return named;
  for (let at = name.indexOf("."); at !== -1; at = name.indexOf(".", at + 1)) {
    const found = own(set.extensions, name.slice(at + 1));
    if (found) return found;
  }
  return set.file;
}
