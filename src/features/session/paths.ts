const trimSlashes = (path: string) => path.replace(/[\\/]+$/, "");

export const splitPath = (path: string) => trimSlashes(path).split(/[\\/]/);

// Windows paths are case-insensitive and may use either slash.
export const comparablePath = (path: string) => trimSlashes(path).replaceAll("/", "\\").toLowerCase();
export const samePath = (a: string, b: string) => comparablePath(a) === comparablePath(b);

export const baseName = (path: string) => splitPath(path).at(-1) || path;

export function isWithin(path: string, base: string) {
  const root = trimSlashes(base);
  const rest = path.slice(root.length);
  return root !== "" && samePath(path.slice(0, root.length), root) && (rest === "" || /^[\\/]/.test(rest));
}

export function relativePath(path: string, base: string) {
  if (!isWithin(path, base)) return path;
  return path.slice(trimSlashes(base).length).replace(/^[\\/]+/, "") || ".";
}

// The Claude app runs a chat with no folder in a scratch workspace of its own.
export const isAppScratch = (path: string) => /[\\/]claude[^\\/]*[\\/](?:.+[\\/])?scratch-workspaces[\\/]/i.test(path);

export const projectFolder = (folder: string | null) => (folder && !isAppScratch(folder) ? folder : null);
