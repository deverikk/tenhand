import type { LookedAt } from "./inspect";
import type { Change } from "./updates";

export type Scope = "user" | "project" | "local";

export type PartKind = "skill" | "command" | "agent" | "hook" | "connector" | "language" | "plugin" | "other";

export interface Part {
  kind: PartKind;
  name: string;
  /** What it runs, or where it connects to. */
  about: string | null;
  file: string | null;
  runs: boolean;
}

export interface Installed {
  id: string;
  about: string;
  scope: Scope;
  enabled: boolean;
  switch: Scope;
  version: string | null;
  newer: string | null;
  parts: Part[];
  missing: boolean;
}

export interface Offered {
  id: string;
  about: string;
  author: string | null;
  category: string | null;
  homepage: string | null;
  parts: Part[] | null;
  byCommand: boolean;
}

export interface Source {
  name: string;
  owner: string | null;
  from: string;
  checked: string | null;
  broken: boolean;
  /** Installed from it in any project. */
  plugins: string[];
}

export interface PluginLook {
  commit: string | null;
  from: string;
  url: string | null;
  parts: Part[];
  files: LookedAt[];
  unread: string[];
  others: number;
  changes: Change[];
}

export const nameOf = (id: string) => id.slice(0, id.lastIndexOf("@"));
export const sourceOf = (id: string) => id.slice(id.lastIndexOf("@") + 1);

export const initials = (name: string) => {
  const letters = name.replace(/[^a-z0-9]/gi, "");
  return `${letters.charAt(0).toUpperCase()}${letters.charAt(1).toLowerCase()}`;
};

const WORDS: Record<Exclude<PartKind, "other">, [one: string, many: string]> = {
  skill: ["skill", "skills"],
  command: ["command", "commands"],
  agent: ["subagent", "subagents"],
  hook: ["hook", "hooks"],
  connector: ["connector", "connectors"],
  language: ["language server", "language servers"],
  plugin: ["other plugin", "other plugins"],
};

export function countParts(parts: Part[]): string[] {
  const kinds = Object.keys(WORDS) as (keyof typeof WORDS)[];
  const counts = kinds.flatMap((kind) => {
    const count = parts.filter((part) => part.kind === kind).length;
    return count ? [`${count} ${WORDS[kind][count === 1 ? 0 : 1]}`] : [];
  });
  return parts.some(({ kind }) => kind === "other") ? [...counts, "something else"] : counts;
}

/** Short enough for the end of a row. */
export function partsText(parts: Part[]): string {
  const [first, ...rest] = countParts(parts);
  if (!first) return "Nothing Claude uses";
  return rest.length === 1 ? `${first}, ${rest[0]}` : rest.length ? `${first} and more` : first;
}

const EVENTS: Record<string, string> = {
  PreToolUse: "Before Claude uses a tool",
  PostToolUse: "After Claude used a tool",
  UserPromptSubmit: "When you send a message",
  SessionStart: "When a session starts",
  SessionEnd: "When a session ends",
  Stop: "When Claude finishes",
  SubagentStop: "When a subagent finishes",
  PreCompact: "Before a session is summarised",
  Notification: "When Claude notifies you",
};

export function partText({ kind, name }: Part): string {
  switch (kind) {
    case "hook":
      return EVENTS[name] ?? `On ${name}`;
    case "command":
      return `/${name}`;
    case "connector":
      return `${name} connector`;
    case "language":
      return `${name} language server`;
    case "agent":
      return `${name} subagent`;
    case "plugin":
      return `Also adds the ${name} plugin`;
    case "other":
      return `“${name}”, which Tenhand doesn't know`;
    default:
      return name;
  }
}

/** Each once, as a plugin can hook the same command up many times. */
export function distinctParts(parts: Part[]): Part[] {
  const seen = new Set<string>();
  return parts.flatMap((part) => {
    const about = part.about?.replaceAll(/\$\{CLAUDE_PLUGIN_ROOT\}[\\/]?/g, "") ?? null;
    const key = JSON.stringify([part.kind, part.name, about]);
    if (seen.has(key)) return [];
    seen.add(key);
    return [{ ...part, about }];
  });
}

export const whoseText = (scope: Scope, project: string) =>
  scope === "user" ? "Yours" : scope === "project" ? project : `Private in ${project}`;

export function removeText({ scope, parts }: Pick<Installed, "scope" | "parts">, project: string): string {
  const [first, ...rest] = countParts(parts);
  const goes = !first ? "It goes" : rest.length ? "Everything it brought goes too" : `Its ${goesWith(first)} too`;
  const where = { user: "in every project", project: `for everyone who has ${project}`, local: `in ${project}` }[scope];
  return `${goes}, ${where}. You can add it again any time.`;
}

const goesWith = (counted: string) => (counted.startsWith("1 ") ? `${counted.slice(2)} goes` : `${counted} go`);

/** Each word has to be somewhere; those with it in the name come first. */
export function search<T extends { id: string; about: string }>(plugins: T[], text: string): T[] {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return plugins;
  const found = plugins.filter(({ id, about }) => {
    const all = `${id} ${about}`.toLowerCase();
    return words.every((word) => all.includes(word));
  });
  const isNamed = ({ id }: T) => words.every((word) => nameOf(id).toLowerCase().includes(word));
  return [...found.filter(isNamed), ...found.filter((plugin) => !isNamed(plugin))];
}

/** A version without a number of its own has nothing to show. */
export function versionsText(before: string | null, after: string | null): string {
  if (!before || !after || after.startsWith("files-") || before === after) return "";
  const short = (version: string) => (/^[0-9a-f]{12,}$/.test(version) ? version.slice(0, 7) : version);
  return `${short(before)} → ${short(after)}`;
}

const DAY = 24 * 60 * 60 * 1000;

export function checkedText(checked: string | null, now = Date.now()): string {
  const at = checked ? Date.parse(checked) : NaN;
  if (Number.isNaN(at)) return "never checked";
  const midnight = new Date(now).setHours(0, 0, 0, 0);
  if (at >= midnight) return "checked today";
  const days = Math.ceil((midnight - at) / DAY);
  return days === 1 ? "checked yesterday" : `checked ${days} days ago`;
}

export const isStale = ({ checked }: Source, now = Date.now()) => !(now - Date.parse(checked ?? "") < DAY);
