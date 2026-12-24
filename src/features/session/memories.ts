import type { Turn } from "./messages";
import { baseName } from "./paths";

export interface Memory {
  path: string;
  title: string;
  whose: "Yours" | "Team" | "Organization";
}

const KEPT = /[\\/]\.claude[\\/]projects[\\/][^\\/]+[\\/]memory[\\/](.+)\.md$/i;
const WRITES = new Set(["Write", "Edit", "MultiEdit"]);
const WHOSE = { personal: "Yours", team: "Team", organization: "Organization" } as const;

function titleOf(path: string): string {
  const name = decodeURIComponent(baseName(path)).replace(/\.md$/i, "").replace(/[-_]+/g, " ").trim();
  return name.charAt(0).toUpperCase() + name.slice(1);
}

/** The list of all memories isn't one itself. */
const isMemory = (path: string) => {
  const name = KEPT.exec(path)?.[1];
  return !!name && name.toUpperCase() !== "MEMORY";
};

export const recalled = (path: string, scope: keyof typeof WHOSE): Memory[] =>
  path.startsWith("<") ? [] : [{ path, title: titleOf(path), whose: WHOSE[scope] ?? "Yours" }];

/** Which memories Claude Code gave Claude for this message, or Claude opened or wrote itself. */
export function memoriesOf(turn: Pick<Turn, "items" | "memories">): { used: Memory[]; saved: Memory[] } {
  const used = new Map((turn.memories ?? []).map((memory) => [memory.path.toLowerCase(), memory]));
  const saved = new Map<string, Memory>();
  for (const item of turn.items) {
    if (item.kind !== "tool" || item.status !== "done") continue;
    const path = item.input?.file_path;
    if (typeof path !== "string" || !isMemory(path)) continue;
    const list = item.name === "Read" ? used : WRITES.has(item.name) ? saved : null;
    const key = path.toLowerCase();
    if (list && !list.has(key)) list.set(key, { path, title: titleOf(path), whose: "Yours" });
  }
  // Claude opens a memory before it changes it.
  for (const key of saved.keys()) used.delete(key);
  return { used: [...used.values()], saved: [...saved.values()] };
}

const several = (count: number) => (count === 1 ? "a memory" : `${count} memories`);

export function memoriesLabel(used: number, saved: number): string {
  if (!saved) return `Used ${several(used)}`;
  return used ? `Used ${several(used)}, saved ${saved === 1 ? "one" : saved}` : `Saved ${several(saved)}`;
}
