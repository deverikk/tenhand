import type { Turn } from "../session/messages";
import { samePath } from "../session/paths";

export interface SkillFile {
  name: string;
  path: string;
  size: number;
}

export interface Skill {
  path: string;
  /** What answers to it: the folder of a skill, the file of a command. */
  name: string;
  origin: "project" | "yours" | "plugin";
  command: boolean;
  plugin: string | null;
  /** Set for this folder in the settings: on, name-only, user-invocable-only or off. */
  listing: string;
  files: SkillFile[];
  text: string;
}

const HEAD = /^(\uFEFF?---[^\S\n]*\n)((?:[\s\S]*?\n)??)(---[^\S\n]*(?:\n|$))/;

/** The settings at the top and the text under them. Together they are the whole file. */
export function splitSkill(text: string) {
  const [all, open, head, close] = HEAD.exec(text) ?? ["", "", "", ""];
  const rest = text.slice(all.length);
  const gap = all ? /^\n*/.exec(rest)![0] : "";
  return { open, head, close: close + gap, body: rest.slice(gap.length) };
}

export function withBody(text: string, body: string): string {
  const { open, head, close } = splitSkill(text);
  return `${open}${head}${close}${body}`;
}

function linesOf(head: string, key: string): { lines: string[]; from: number; to: number } | null {
  const lines = head.split("\n");
  const from = lines.findIndex((line) => line.startsWith(`${key}:`));
  if (from < 0) return null;
  let to = from + 1;
  while (to < lines.length && /^(\s|-\s|$)/.test(lines[to])) to++;
  while (!lines[to - 1].trim()) to--;
  return { lines, from, to };
}

function rawValue(text: string, key: string): string[] | null {
  const found = linesOf(splitSkill(text).head, key);
  if (!found) return null;
  const [first, ...rest] = found.lines.slice(found.from, found.to);
  return [first.slice(key.length + 1).trim(), ...rest];
}

function unquote(value: string): string {
  if (/^".*"$/s.test(value)) {
    try {
      return String(JSON.parse(value));
    } catch {
      return value.slice(1, -1);
    }
  }
  if (/^'.*'$/s.test(value)) return value.slice(1, -1).replaceAll("''", "'");
  return value.replace(/\s+#.*$/s, "");
}

export function readValue(text: string, key: string): string | null {
  const raw = rawValue(text, key);
  if (!raw) return null;
  const [first, ...rest] = raw;
  const lines = rest.map((line) => line.trim());
  if (/^[|>][+\-\d]*$/.test(first)) return lines.join(first.startsWith("|") ? "\n" : " ");
  return unquote([first, ...lines].join(" ").trim());
}

/** Commas and spaces separate names, except inside brackets. */
const splitNames = (value: string) =>
  (value.match(/(?:\([^)]*\)|[^\s,(])+/g) ?? []).map((name) => unquote(name)).filter(Boolean);

export function readList(text: string, key: string): string[] {
  const raw = rawValue(text, key);
  if (!raw) return [];
  const items = raw.slice(1).filter((line) => /^\s*-\s/.test(line));
  if (!raw[0] && items.length) return items.map((line) => unquote(line.replace(/^\s*-\s+/, "").trim()));
  const value = readValue(text, key) ?? "";
  return splitNames(value.replace(/^\[(.*)\]$/s, "$1"));
}

const isPlain = (value: string) =>
  /^[a-z/][^\n]*$/i.test(value) && !/:\s|\s#|[:\s]$/.test(value) && !/^(true|false|null|yes|no|on|off)$/i.test(value);

/** Changes one setting and leaves every other line as it was. Null takes it out. */
export function setValue(text: string, key: string, value: string | null): string {
  const { open, head, close, body } = splitSkill(text);
  const line = value === null ? [] : [`${key}: ${isPlain(value) ? value : JSON.stringify(value)}`];
  if (!open) return line.length ? `---\n${line[0]}\n---\n\n${body}` : text;
  const found = linesOf(head, key);
  if (!found) return line.length ? `${open}${head}${line[0]}\n${close}${body}` : text;
  const { lines, from, to } = found;
  return `${open}${[...lines.slice(0, from), ...line, ...lines.slice(to)].join("\n")}${close}${body}`;
}

export const setList = (text: string, key: string, names: string[]) =>
  setValue(text, key, names.length ? names.join(", ") : null);

export type Starter = "both" | "you" | "claude";

export function whoStarts(text: string, listing = "on"): Starter {
  if (listing === "user-invocable-only" || readValue(text, "disable-model-invocation") === "true") return "you";
  return readValue(text, "user-invocable") === "false" ? "claude" : "both";
}

/** For numbers and true, which would be text to Claude Code in quotes. */
export function setPlain(text: string, key: string, value: string | null): string {
  const cleared = setValue(text, key, null);
  return value === null ? cleared : setValue(cleared, key, "x").replace(`${key}: x`, () => `${key}: ${value}`);
}

export function setWhoStarts(text: string, who: Starter): string {
  const next = setPlain(text, "disable-model-invocation", who === "you" ? "true" : null);
  return setPlain(next, "user-invocable", who === "claude" ? "false" : null);
}

export const typedAs = ({ name, plugin }: Pick<Skill, "name" | "plugin">) =>
  plugin ? `/${plugin}:${name}` : `/${name}`;

/** Whether Claude opened the skill by itself. */
export const openedSkill = (turns: Turn[], name: string) =>
  turns.some(({ items }) =>
    items.some((item) => item.kind === "tool" && item.name === "Skill" && item.input?.skill === name),
  );

export const slug = (text: string) =>
  text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);

export function nameProblem(name: string): string | null {
  if (!name) return "A skill needs a name.";
  if (/^[a-z0-9][a-z0-9-]{0,63}$/.test(name)) return null;
  const better = slug(name);
  return `Use small letters and dashes.${better ? ` ${better} would work.` : ""}`;
}

export function freeName(wanted: string, taken: string[]): string {
  if (!taken.includes(wanted)) return wanted;
  let number = 2;
  while (taken.includes(`${wanted}-${number}`)) number++;
  return `${wanted}-${number}`;
}

/** Claude Code uses your own skill when a project has one of the same name. */
export const hiddenBy = (skill: Skill, all: Skill[]) =>
  skill.origin === "project" && !skill.command
    ? all.find((other) => other.origin === "yours" && !other.command && other.name === skill.name)
    : undefined;

export interface SkillGroup {
  title: string;
  skills: Skill[];
}

export const skillGroups = (skills: Skill[], project: string): SkillGroup[] =>
  [
    { title: project, skills: skills.filter(({ origin }) => origin === "project") },
    { title: "Yours", skills: skills.filter(({ origin }) => origin === "yours") },
    { title: "From plugins", skills: skills.filter(({ origin }) => origin === "plugin") },
  ].filter((group) => group.skills.length);

export function aboutSkill(skill: Skill, all: Skill[]): string {
  if (skill.listing === "off") return "Off";
  if (hiddenBy(skill, all)) return "Hidden by yours";
  if (skill.plugin) return `Part of ${skill.plugin}`;
  const about = readValue(skill.text, "description");
  if (about) return about;
  return skill.command ? "Command, only when you type it" : "Doesn't say when to use it";
}

const folderOf = (path: string) => path.replace(/[\\/][^\\/]*$/, "");

export const skillPath = (place: string, name: string) => `${place}\\skills\\${name}\\SKILL.md`;

/** A skill that is being written but isn't on disk. Null when the path isn't a skill in these places. */
export function newSkill(path: string, text: string, home: string, project: string): Skill | null {
  if (!/[\\/]SKILL\.md$/.test(path)) return null;
  const folder = folderOf(path);
  const place = folderOf(folder);
  const yours = home !== "" && samePath(place, `${home}\\skills`);
  if (!yours && !(project && samePath(place, `${project}\\.claude\\skills`))) return null;
  return {
    path,
    name: folder.slice(place.length + 1),
    origin: yours ? "yours" : "project",
    command: false,
    plugin: null,
    listing: "on",
    files: [],
    text,
  };
}

/** The name to save under, when it isn't the one the folder has. */
export function newName(text: string, before: string | null, folder: string): string | null {
  const name = readValue(text, "name");
  if (before === null) return name ?? folder;
  return name !== null && name !== readValue(before, "name") && name !== folder ? name : null;
}
