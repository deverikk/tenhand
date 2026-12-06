import { readFile, stat } from "node:fs/promises";

const MAX_BYTES = 1024 * 1024;
const CHANGES_FILES = new Set(["Write", "Edit", "MultiEdit"]);

export async function currentContent(toolName: string, input: Record<string, unknown>) {
  const path = input.file_path;
  if (!CHANGES_FILES.has(toolName) || typeof path !== "string" || !path) return undefined;
  try {
    if ((await stat(path)).size > MAX_BYTES) return undefined;
    return await readFile(path, "utf8");
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT" ? null : undefined;
  }
}
