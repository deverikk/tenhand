import { hookName, mainOf, mainText, typeOf, type HookEntry } from "./hooks";
import type { LookedAt } from "./inspect";
import type { Config } from "./connectors";

export type Kind = "skill" | "agent" | "command" | "hook" | "connector";

export interface FoundItem {
  kind: Kind;
  name: string;
  /** Missing for a hook or a connector, which `setup` has all of. */
  place: unknown;
  setup: Record<string, unknown> | null;
  runs: boolean;
}

export const KINDS: Record<Kind, string> = {
  skill: "Skill",
  agent: "Subagent",
  command: "Command",
  hook: "Hook",
  connector: "Connector",
};

const hookIn = (item: FoundItem, file = "") => ({ file, ...item.setup }) as unknown as HookEntry;
/** The hook as the settings file `file` would have it. */
export function hookFor(item: FoundItem, file: string): HookEntry {
  const { event, matcher, hook } = hookIn(item);
  return { file, event, matcher: matcher ?? null, hook };
}

export const itemName = (item: FoundItem) =>
  item.kind === "hook" ? hookName(hookIn(item)) : item.kind === "command" ? `/${item.name}` : item.name;

export function itemAbout(item: FoundItem): string {
  const { kind, runs, setup } = item;
  if (needsPlugin(item)) return `${KINDS[kind]}, needs its plugin`;
  if (kind === "connector") return `Connector, ${setup?.url ? "on the web" : "starts a program"}`;
  if (kind === "hook") return "Hook, runs by itself";
  return `${KINDS[kind]}, ${runs ? "has files that can run" : "text only"}`;
}

/** It runs a file that only comes along with a plugin. */
export const needsPlugin = ({ setup }: FoundItem) => JSON.stringify(setup ?? {}).includes("CLAUDE_PLUGIN_ROOT");

/** It names a script in the project, which isn't added with it. */
export const needsScript = ({ setup }: FoundItem) =>
  /CLAUDE_PROJECT_DIR|\.claude[\\/]+hooks/.test(JSON.stringify(setup ?? {}));

/** A hook has no files, so what it runs and the rest of it are shown as two. */
export function hookFiles(item: FoundItem): LookedAt[] {
  const entry = hookIn(item);
  const all = JSON.stringify({ event: entry.event, matcher: entry.matcher, hook: entry.hook }, null, 2);
  const file = (name: string, text: string, runs: boolean) => ({ name, size: text.length, runs, text });
  const main = mainOf(entry);
  if (!main) return [file("All of it", all, true)];
  const label = typeOf(entry) === "command" ? "What it runs" : main.label;
  return [file(label, mainText(entry), true), file("All of it", all, false)];
}

export const pastedFrom = ({ name, setup }: FoundItem) => ({ name, config: (setup ?? {}) as Config });

export const commandPath = (place: string, name: string) => `${place}\\commands\\${name}.md`;
