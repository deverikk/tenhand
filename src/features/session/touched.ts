import type { Turn } from "./messages";

const FILE_TOOLS = new Set(["Read", "Edit", "MultiEdit", "Write", "NotebookEdit"]);

/** Full paths of the files a session read or edited. */
export function touchedPaths(turns: Turn[], cwd: string): string[] {
  const paths = new Set<string>();
  for (const turn of turns) {
    for (const item of turn.items) {
      if (item.kind !== "tool" || !FILE_TOOLS.has(item.name)) continue;
      const path = item.input?.file_path ?? item.input?.notebook_path;
      if (typeof path === "string" && path) paths.add(/^([A-Za-z]:|[\\/])/.test(path) ? path : `${cwd}\\${path}`);
    }
  }
  return [...paths];
}
