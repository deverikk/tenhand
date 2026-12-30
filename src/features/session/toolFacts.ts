import { readDenial } from "../../../sidecar/src/denial.ts";
import { blockedOf } from "./blocked";
import { fileDiff, type DiffLine } from "./fileDiff";
import { pictureSize } from "./pictures";
import type { PermissionRequest } from "./protocol";
import { foundText, searchResults, siteOf, webResults } from "./searchResults";
import type { ToolCall } from "./ToolCard";
import { SHOW_ARTIFACT, toolLabel } from "./tools";

export type ToolKind = "command" | "edit" | "read" | "search" | "web" | "page" | "other";

const KINDS: Record<string, ToolKind> = {
  Bash: "command",
  PowerShell: "command",
  Edit: "edit",
  MultiEdit: "edit",
  Write: "edit",
  Read: "read",
  Grep: "search",
  Glob: "search",
  WebSearch: "web",
  WebFetch: "page",
};

export const kindOf = (name: string): ToolKind => KINDS[name] ?? "other";

const CARD_LABELS: Record<string, string> = {
  Bash: "Run",
  PowerShell: "Run",
  Grep: "Search",
  Glob: "Search",
  WebSearch: "Search the web",
  WebFetch: "Read page",
  Skill: "Open skill",
};

export function cardLabel(name: string): string {
  if (CARD_LABELS[name]) return CARD_LABELS[name];
  const label = toolLabel(name);
  if (!name.startsWith("mcp__") || label !== name.split("__").slice(1).join(" ")) return label;
  const [server, ...tool] = name.split("__").slice(1);
  return [server, tool.join(" ")].map((part) => part.replaceAll("_", " ")).join(" · ");
}

const DONE_LABELS: Record<string, string> = {
  Run: "Ran",
  Edit: "Edited",
  MultiEdit: "Edited",
  NotebookEdit: "Edited",
  Write: "Wrote",
  Search: "Searched",
  "Search the web": "Searched the web",
  "Open skill": "Opened skill",
  Start: "Started",
  Stop: "Stopped",
  "Fill in a command": "Filled in a command",
  Wait: "Waited",
  "Zoom in": "Zoomed in",
  "Change the size": "Changed the size",
};

/** The label as it reads in a line of text. A command Claude described needs none. */
export function rowLabel({ name, status, input }: ToolCall): string {
  if (kindOf(name) === "command" && text(input?.description)) return "";
  const label = cardLabel(name);
  return status === "running" ? label : (DONE_LABELS[label] ?? label);
}

const text = (value: unknown) => (typeof value === "string" ? value : "");
const count = (value: unknown) => (typeof value === "number" && value > 0 ? value : null);

/** What went wrong, without the tags Claude Code puts around it for the model. */
export const errorText = (output: string | undefined) =>
  (output ?? "").replace(/^\s*<tool_use_error>([\s\S]*?)<\/tool_use_error>\s*$/, "$1");

export interface CommandRun {
  command: string;
  output: string;
  exitCode: number | null;
  background: boolean;
}

export function commandRun(tool: ToolCall): CommandRun {
  const output = tool.status === "failed" ? errorText(tool.output) : (tool.output ?? "");
  const exit = tool.status === "failed" ? /^Exit code (\d+)(?:\r?\n|$)/.exec(output) : null;
  return {
    command: text(tool.input?.command),
    output: exit ? output.slice(exit[0].length) : output,
    exitCode: exit ? Number(exit[1]) : null,
    background: tool.input?.run_in_background === true || /^Command running in background with ID/.test(output),
  };
}

export interface ReadPlace {
  from: number;
  to: number;
  /** Only a part of the file was asked for, so the rest is unread. */
  part: boolean;
}

/** The lines a Read returned, from the numbers it puts before each. */
export function readPlace(tool: ToolCall): ReadPlace | null {
  if (tool.status !== "done" || !tool.output) return null;
  const from = /^\s*(\d+)(?:\t|→)/.exec(tool.output);
  if (!from) return null;
  let to = Number(from[1]);
  for (const [, line] of tool.output.matchAll(/^\s*(\d+)(?:\t|→)/gm)) if (Number(line) === to + 1) to++;
  const { offset, limit } = tool.input ?? {};
  return { from: Number(from[1]), to, part: count(offset) !== null || count(limit) !== null };
}

export interface ToolChange {
  hunks: DiffLine[][];
  added: number | null;
  removed: number | null;
  created: boolean;
  /** Line numbers are the file's own, not counted from the start of the change. */
  numbered: boolean;
}

const MAX_NEW_LINES = 2000;

/** The change an edit made: what Claude Code reported when it ran, else what Claude asked for. */
export function toolChange(tool: ToolCall): ToolChange | null {
  if (tool.name === "Write") {
    const content = text(tool.input?.content);
    const created = tool.patch?.created ?? /^File created successfully/.test(tool.output ?? "");
    if (tool.hunks?.length && !created) {
      return { hunks: tool.hunks, added: tool.patch!.added, removed: tool.patch!.removed, created, numbered: true };
    }
    const lines = content.replace(/\r?\n$/, "").split(/\r?\n/);
    const all = content ? lines.length : 0;
    const shown = lines.slice(0, Math.min(all, MAX_NEW_LINES));
    return {
      hunks: all ? [shown.map((line, i) => ({ kind: created ? "add" : "context", text: line, newLine: i + 1 }))] : [],
      added: created ? all : null,
      removed: created ? 0 : null,
      created,
      numbered: true,
    };
  }
  if (tool.hunks?.length && tool.patch) {
    return { hunks: tool.hunks, added: tool.patch.added, removed: tool.patch.removed, created: false, numbered: true };
  }
  if (!tool.input) return null;
  const diff = fileDiff({ toolName: tool.name, input: tool.input } as PermissionRequest);
  return diff && { hunks: diff.hunks, added: diff.added, removed: diff.removed, created: false, numbered: false };
}

/** The lines of a patch as Claude Code reports it. */
export function patchHunks(patch: unknown): DiffLine[][] {
  if (!Array.isArray(patch)) return [];
  return patch.flatMap((hunk: { oldStart?: unknown; newStart?: unknown; lines?: unknown } | null) => {
    if (!Array.isArray(hunk?.lines)) return [];
    let oldLine = Number(hunk.oldStart) || 1;
    let newLine = Number(hunk.newStart) || 1;
    const lines: DiffLine[] = [];
    for (const line of hunk.lines) {
      if (typeof line !== "string" || line.startsWith("\\")) continue;
      const text = line.slice(1);
      if (line.startsWith("+")) lines.push({ kind: "add", text, newLine: newLine++ });
      else if (line.startsWith("-")) lines.push({ kind: "remove", text, oldLine: oldLine++ });
      else lines.push({ kind: "context", text, oldLine: oldLine++, newLine: newLine++ });
    }
    return [lines];
  });
}

const CHANGE_LINES = 12;

/** The start of the first change, and what else there is. */
export function firstChange(change: ToolChange): { lines: DiffLine[]; rest: string } {
  const first = change.hunks[0] ?? [];
  const more = change.hunks.length - 1;
  const cut = first.length - CHANGE_LINES;
  const rest = [
    cut > 0 && `${cut.toLocaleString()} more ${cut === 1 ? "line" : "lines"}`,
    more > 0 && `${more} more ${more === 1 ? "change" : "changes"} in this file`,
  ];
  return { lines: first.slice(0, CHANGE_LINES), rest: rest.filter(Boolean).join(", ") };
}

export const clockOf = (ms: number) => {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
};

export function tookText(ms: number): string {
  const seconds = ms / 1000;
  if (seconds < 9.95) return `${Math.max(0.1, seconds).toFixed(1)} s`;
  const whole = Math.round(seconds);
  return whole < 60 ? `${whole} s` : `${Math.floor(whole / 60)} m ${whole % 60} s`;
}

export interface Fact {
  text: string;
  bad?: boolean;
  change?: { added: number; removed: number };
  isNew?: boolean;
}

const fact = (text: string): Fact => ({ text });

function failure(tool: ToolCall): Fact {
  const run = kindOf(tool.name) === "command" ? commandRun(tool) : null;
  if (run?.exitCode != null) return { text: `Exit code ${run.exitCode}`, bad: true };
  if (tool.name === "Read" && /does not exist|ENOENT|no such file/i.test(tool.output ?? "")) {
    return { text: "Not found", bad: true };
  }
  return { text: "Failed", bad: true };
}

function resultFact(tool: ToolCall): Fact | null {
  if (tool.pictures?.length === 1) {
    const size = pictureSize(tool.pictures[0]);
    return size && fact(`${size.width} × ${size.height}`);
  }
  if (tool.pictures?.length) return fact(`${tool.pictures.length} pictures`);
  switch (kindOf(tool.name)) {
    case "command":
      return commandRun(tool).background ? fact("In the background") : null;
    case "edit": {
      const change = toolChange(tool);
      if (!change) return null;
      const { added, removed, created } = change;
      return { text: "", isNew: created, change: added === null ? undefined : { added, removed: removed ?? 0 } };
    }
    case "read": {
      const pages = text(tool.input?.pages);
      if (pages) return fact(`Page${/[-,]/.test(pages) ? "s" : ""} ${pages.replace("-", " to ")}`);
      const place = readPlace(tool);
      if (!place) return null;
      return fact(place.from === place.to ? `Line ${place.from}` : `Lines ${place.from} to ${place.to}`);
    }
    case "search": {
      const found = searchResults(tool.name, tool.input, tool.output);
      return found && fact(foundText(found));
    }
    case "web": {
      const found = webResults(tool.output);
      return found && fact(`${found.length} ${found.length === 1 ? "result" : "results"}`);
    }
    default:
      return null;
  }
}

const SHOWS_TIME = new Set<ToolKind>(["command", "page"]);
const WAIT = "mcp__tenhand__preview_wait";

/** The one thing worth knowing about a step while its card is closed. */
export function toolFact(tool: ToolCall): Fact | null {
  if (tool.status === "running") return null;
  if (tool.status === "stopped") return fact("Stopped");
  if (tool.status === "failed") {
    if (blockedOf(tool)) return fact("Blocked");
    return readDenial(tool.output) ? fact("Denied") : failure(tool);
  }
  const found = resultFact(tool);
  if (found) return found;
  return tool.ms !== undefined && (SHOWS_TIME.has(kindOf(tool.name)) || tool.name === WAIT)
    ? fact(tookText(tool.ms))
    : null;
}

export interface CardSummary {
  text: string;
  /** Said after it as prose, such as where a search looked. */
  rest?: string;
  /** A path, whose end matters most, or code; anything else reads as prose. */
  style: "path" | "code" | "prose";
}

export function cardSummary(tool: ToolCall): CardSummary {
  switch (kindOf(tool.name)) {
    case "edit":
    case "read":
      return { text: tool.summary, style: "path" };
    case "search": {
      const pattern = text(tool.input?.pattern);
      return { text: pattern, rest: tool.summary.slice(pattern.length), style: "code" };
    }
    case "command":
      return { text: tool.summary, style: text(tool.input?.description) ? "prose" : "code" };
    case "page":
      return { text: siteOf(tool.summary), style: "prose" };
    default:
      return { text: tool.summary, style: "prose" };
  }
}

/** Whether a card shows its content without being asked: pictures, and a command that fails as you watch. */
export function opensItself(tool: ToolCall): boolean {
  if (tool.name === SHOW_ARTIFACT) return false;
  if (tool.pictures?.length) return true;
  const failed = tool.status === "failed" && !readDenial(tool.output) && !blockedOf(tool);
  return failed && tool.startedAt !== undefined && kindOf(tool.name) === "command";
}

export interface Field {
  name: string;
  value: string;
  /** Nested data, kept as JSON. */
  json: boolean;
}

const fieldName = (key: string) => {
  const words = key
    .replace(/([a-z\d])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim()
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

export function toolFields(input: Record<string, unknown> | undefined): Field[] {
  return Object.entries(input ?? {}).flatMap(([key, value]): Field[] => {
    if (value === undefined || value === null || value === "") return [];
    const name = fieldName(key) || key;
    if (typeof value === "object") return [{ name, value: JSON.stringify(value, null, 2), json: true }];
    if (typeof value === "boolean") return [{ name, value: value ? "Yes" : "No", json: false }];
    return [{ name, value: String(value), json: false }];
  });
}
