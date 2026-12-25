import { connectorName, tokensText } from "./context";
import type { Turn } from "./messages";
import { baseName, isWithin, relativePath } from "./paths";
import type { ContextReading } from "./protocol";
import type { KnownPull } from "./pullMarks";
import type { ToolCall } from "./ToolCard";
import { SHOW_ARTIFACT, shownArtifact } from "./tools";
import { EDIT_TOOLS } from "./turnFiles";

export type NextStep = "commit" | "openPull" | "merge" | "pull" | null;

/** The one thing to do next, which gets the card's only dark button. */
export function nextStep(at: {
  running: boolean;
  uncommitted: number;
  /** Commits its branch has over its base; null when it has no branch of its own. */
  ahead: number | null;
  onGithub: boolean;
  pulls: KnownPull[];
}): NextStep {
  if (at.running) return null;
  if (at.uncommitted) return "commit";
  if (at.pulls.some(({ mark }) => mark.state !== "merged" && mark.state !== "closed")) return "pull";
  if (!at.ahead || at.pulls.length) return null;
  return at.onGithub ? "openPull" : "merge";
}

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

export function changesText(at: { running: boolean; uncommitted: number; ahead: number | null; files: number }) {
  const files = `in ${count(at.files, "file")}`;
  if (at.running) return `${files} so far`;
  return at.uncommitted || !at.ahead ? files : `in ${count(at.ahead, "commit")}`;
}

export interface Made {
  kind: "artifact" | "file";
  name: string;
  path: string;
}

const READABLE = /\.(md|markdown|txt|csv|tsv|pdf|docx|xlsx|pptx)$/i;
const OWN_FOLDERS = /(^|[\\/])\.(claude|tenhand)[\\/]/;

const created = (tool: ToolCall) => tool.patch?.created ?? /^File created successfully/.test(tool.output ?? "");

const finishedTools = (turns: readonly Turn[]) =>
  turns
    .flatMap((turn) => turn.items)
    .filter((item): item is ToolCall => item.kind === "tool" && item.status === "done");

const pathOf = (tool: ToolCall) => (typeof tool.input?.file_path === "string" ? tool.input.file_path : "");

export function madeHere(turns: readonly Turn[], cwd: string): Made[] {
  const made = new Map<string, Made>();
  const add = (item: Made) => {
    const key = `${item.kind}:${item.path.toLowerCase()}`;
    made.delete(key);
    made.set(key, item);
  };
  for (const tool of finishedTools(turns)) {
    if (tool.name === SHOW_ARTIFACT) {
      const name = shownArtifact(tool.input, tool.output);
      if (name) add({ kind: "artifact", name, path: name });
      continue;
    }
    const path = tool.name === "Write" ? pathOf(tool) : "";
    if (!path) continue;
    const inside = relativePath(path, cwd);
    if (/^\.artifacts[\\/][^\\/]+$/.test(inside)) add({ kind: "artifact", name: baseName(path), path: baseName(path) });
    else if (READABLE.test(path) && !OWN_FOLDERS.test(path) && created(tool)) {
      add({ kind: "file", name: baseName(path), path });
    }
  }
  return [...made.values()].reverse();
}

export interface Edited {
  name: string;
  path: string;
  edits: number;
}

/** What Claude changed, for a folder where git can't say. */
export function editedFiles(turns: readonly Turn[], cwd: string, made: readonly Made[]): Edited[] {
  const files = new Map<string, Edited>();
  const listed = new Set(made.map((item) => item.path.toLowerCase()));
  for (const tool of finishedTools(turns)) {
    const path = EDIT_TOOLS.has(tool.name) ? pathOf(tool) : "";
    const key = path.toLowerCase();
    if (!path || listed.has(key) || OWN_FOLDERS.test(path) || /^\.artifacts[\\/]/.test(relativePath(path, cwd)))
      continue;
    const known = files.get(key);
    files.delete(key);
    files.set(key, { name: baseName(path), path, edits: (known?.edits ?? 0) + 1 });
  }
  return [...files.values()].reverse();
}

export const fileTarget = (path: string, cwd: string) => ({
  path,
  shown: relativePath(path, cwd),
  outside: !isWithin(path, cwd),
  line: null,
  endLine: null,
  remembered: null,
});

export interface Instruction {
  path: string;
  name: string;
  whose: string;
  tokens: number;
}

const WHOSE: Record<string, string> = {
  Project: "This project",
  Local: "Yours, this project",
  User: "Yours, everywhere",
  Managed: "Your organization",
};

const isNotes = (path: string) => baseName(path) === "MEMORY.md";

export interface Given {
  instructions: Instruction[];
  notes: string | null;
  connectors: string[];
}

export function givenTo(reading: Pick<ContextReading, "memory" | "servers">, off: readonly string[]): Given {
  return {
    instructions: reading.memory
      .filter(({ path }) => !isNotes(path))
      .map(({ path, type, tokens }) => ({ path, name: baseName(path), whose: WHOSE[type] ?? "", tokens })),
    notes: reading.memory.find(({ path }) => isNotes(path))?.path ?? null,
    connectors: reading.servers
      .filter(({ name, status }) => status === "connected" && !off.includes(name))
      .map(({ name }) => connectorName(name)),
  };
}

export function givenText({ instructions, notes, connectors }: Given): string {
  return [
    instructions.length && count(instructions.length, "instruction file"),
    notes && "memory",
    connectors.length && count(connectors.length, "connector"),
  ]
    .filter(Boolean)
    .join(", ");
}

/** Instructions this long are followed less well, and cost with every message. */
const LONG_INSTRUCTIONS = 10_000;

export type Problem =
  | { kind: "signIn"; name: string; text: string; account: boolean }
  | { kind: "stopped"; name: string; text: string }
  | { kind: "long"; text: string; path: string };

/** `worked` holds the connectors that were connected before: one never set up isn't a problem. */
export function problemsOf(
  reading: Pick<ContextReading, "memory" | "servers">,
  off: readonly string[],
  worked: ReadonlySet<string>,
): Problem[] {
  const servers = reading.servers.filter(({ name }) => worked.has(name) && !off.includes(name));
  return [
    ...servers
      .filter(({ status }) => status === "needs-auth")
      .map(({ name }): Problem => ({
        kind: "signIn",
        name,
        text: `${connectorName(name)} needs you to sign in again`,
        account: name !== connectorName(name),
      })),
    ...servers
      .filter(({ status }) => status === "failed")
      .map(({ name }): Problem => ({ kind: "stopped", name, text: `${connectorName(name)} stopped working` })),
    ...reading.memory
      .filter(({ tokens }) => tokens >= LONG_INSTRUCTIONS)
      .map(({ path, tokens }): Problem => ({
        kind: "long",
        text: `${baseName(path)} is very long, ${tokensText(tokens)}`,
        path,
      })),
  ];
}
