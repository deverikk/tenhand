import type { EffortLevel, SessionMode } from "../session";

/** What a template fills in. Blanks are written ‹like this›. */
export interface TemplateContent {
  title: string;
  prompt: string;
  planFirst: boolean;
  model: string | null;
  effort: EffortLevel | null;
  permissionMode: SessionMode | null;
}

export interface Template extends TemplateContent {
  id: string;
  name: string;
  note?: string;
}

export interface TemplateFile {
  path: string;
  file: string;
  /** Kept with the project, where others can change it. */
  project: boolean;
  /** Null when it can't be read. */
  text: string | null;
}

const plain = { planFirst: false, model: null, effort: null, permissionMode: null };

export const BLANK: TemplateContent = { title: "", prompt: "", ...plain };

export const BUILT_IN: readonly Template[] = [
  {
    ...plain,
    id: "bug-fix",
    name: "Bug fix",
    note: "Find the cause, then fix",
    title: "Fix: ‹what goes wrong›",
    prompt: `When I ‹what you do›, I expect ‹what should happen›, but ‹what happens instead›.

Find the cause first. Add a test that fails without the fix.

Done when:
- It no longer happens
- A new test covers it`,
  },
  {
    ...plain,
    id: "feature",
    name: "Feature",
    note: "Plan first, with tests",
    title: "",
    planFirst: true,
    prompt: `Let people ‹do what›, so that ‹why›.

Follow how similar parts of the project are built. Add tests for what's new.

Done when:
- ‹what you'd check yourself›
- Tests cover it`,
  },
  {
    ...plain,
    id: "refactor",
    name: "Refactor",
    note: "Nothing changes for users",
    title: "Refactor ‹what›",
    prompt: `Change ‹what› so that ‹what gets easier›.

Nothing changes for users. Where no test covers what you move, add one before you start.

Done when:
- Everything works as before
- The tests that were there pass unchanged`,
  },
  {
    ...plain,
    id: "dependencies",
    name: "Update dependencies",
    note: "One at a time",
    title: "Update dependencies",
    prompt: `Update this project's dependencies, one at a time.

For each new major version, read what changed and adapt the code where needed. Run the checks after each one. Leave out any that need a larger change.

Done when:
- Everything that can be updated is
- The checks pass
- You've listed what you left out, and why`,
  },
];

const GAP = /‹[^‹›\n]{1,80}›/g;

export const blanksIn = (text: string) =>
  [...text.matchAll(GAP)].map((found) => ({ start: found.index, end: found.index + found[0].length }));

/** The first blank from here on. */
export const blankFrom = (text: string, from: number) => blanksIn(text).find(({ start }) => start >= from) ?? null;

/** The words of a blank nobody filled in would read as part of the task. */
export const withoutBlanks = (text: string) => text.replace(GAP, "…");

const shown = (text: string) => text.replace(/\{\{\s*([^{}\n]{1,80}?)\s*\}\}/g, "‹$1›");
const written = (text: string) => text.replace(GAP, (blank) => `{{${blank.slice(1, -1)}}}`);

const EFFORTS = ["low", "medium", "high", "xhigh", "max"];
const MODES = ["default", "acceptEdits", "auto"];

function valueOf(line: string): string {
  const value = line.trim();
  if (!value.startsWith('"')) return value;
  try {
    return String(JSON.parse(value));
  } catch {
    return value;
  }
}

/** Reads a template's file; null when it isn't one. */
export function readTemplate({ path, file, project, text }: TemplateFile): Template | null {
  if (text === null) return null;
  const lines = text
    .replace(/^\uFEFF/, "")
    .replaceAll("\r\n", "\n")
    .split("\n");
  const head = new Map<string, string>();
  let body = lines;
  if (lines[0]?.trimEnd() === "---") {
    const end = lines.findIndex((line, at) => at > 0 && line.trimEnd() === "---");
    if (end < 0) return null;
    for (const line of lines.slice(1, end)) {
      const at = line.indexOf(":");
      if (at > 0) head.set(line.slice(0, at).trim().toLowerCase(), valueOf(line.slice(at + 1)));
    }
    body = lines.slice(end + 1);
  }
  const prompt = shown(body.join("\n").trim());
  const title = shown(head.get("title") ?? "");
  if (!prompt && !title) return null;
  const effort = head.get("effort") ?? "";
  const mode = head.get("permissions") ?? "";
  return {
    id: path,
    name: head.get("name") || file.replace(/\.md$/i, ""),
    title,
    prompt,
    planFirst: head.get("plan-first") === "true",
    model: head.get("model") || null,
    effort: EFFORTS.includes(effort) ? (effort as EffortLevel) : null,
    // Someone else's file can't decide what runs here without asking.
    permissionMode: !project && MODES.includes(mode) ? (mode as SessionMode) : null,
  };
}

const quoted = (value: string) => (/^["'\s]|\s$|\n/.test(value) ? JSON.stringify(value) : value);

export function writeTemplate(name: string, content: TemplateContent): string {
  const head = [
    `name: ${quoted(name)}`,
    content.title.trim() && `title: ${quoted(written(content.title.trim()))}`,
    content.planFirst && "plan-first: true",
    content.model && `model: ${content.model}`,
    content.effort && `effort: ${content.effort}`,
    content.permissionMode && `permissions: ${content.permissionMode}`,
  ].filter(Boolean);
  return `---\n${head.join("\n")}\n---\n\n${written(content.prompt.trim())}\n`;
}
