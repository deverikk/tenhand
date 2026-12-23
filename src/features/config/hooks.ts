import { FILTER_CHOICES, MOMENTS, momentOf, momentTitle, type Filter } from "./moments";

/** One hook as its settings file has it. */
export interface HookEntry {
  file: string;
  event: string;
  matcher: string | null;
  hook: Record<string, unknown>;
}

export interface FoundHook {
  entry: HookEntry;
  origin: "project" | "yours" | "plugin";
  private: boolean;
  plugin: string | null;
}

/** One that came with the project and waits for a yes. */
export interface AskedHook {
  key: string;
  place: string;
  /** Null when it is set up in a skill, command or subagent. */
  event: string | null;
  matcher: string | null;
  command: string;
  was: string | null;
  changedScripts: string[];
}

export interface HeldHooks {
  asked: AskedHook[];
  refused: number;
}

export interface Hook extends FoundHook {
  /** From what it is, as hooks have no name or number of their own. */
  key: string;
}

const KEY = "hook:";
export const textOf = (entry: HookEntry) => JSON.stringify(entry, null, 2);
export const hookKey = (entry: HookEntry) => KEY + textOf(entry);
export const newHookKey = () => `${KEY}new ${crypto.randomUUID()}`;
export const isHookKey = (key: string) => key.startsWith(KEY);

export function readEntry(text: string): HookEntry | null {
  try {
    const { file, event, matcher, hook } = JSON.parse(text) as HookEntry;
    const right = typeof file === "string" && typeof event === "string" && typeof hook === "object" && hook !== null;
    return right ? { file, event, matcher: matcher ?? null, hook } : null;
  } catch {
    return null;
  }
}

export interface Place {
  file: string;
  label: string;
  note: string;
  origin: "project" | "yours";
  private: boolean;
}

export function hookPlaces(home: string, folder: string, project: string): Place[] {
  const yours: Place = {
    file: `${home}\\settings.json`,
    label: "Yours",
    note: "Every project, only you",
    origin: "yours",
    private: false,
  };
  if (!folder) return [yours];
  const here = `${folder}\\.claude\\settings`;
  return [
    { file: `${here}.local.json`, label: "Private", note: "This project, only you", origin: "project", private: true },
    {
      file: `${here}.json`,
      label: project,
      note: "Runs for everyone who has the project",
      origin: "project",
      private: false,
    },
    yours,
  ];
}

/** Where the main text of each kind is. Tools of connectors have none. */
const MAIN: Record<string, { field: string; label: string } | undefined> = {
  command: { field: "command", label: "Command" },
  prompt: { field: "prompt", label: "Question for Claude" },
  agent: { field: "prompt", label: "Job for a subagent" },
  http: { field: "url", label: "Address" },
};
export const typeOf = ({ hook }: HookEntry) => String(hook.type ?? "command");
export const mainOf = (entry: HookEntry) => MAIN[typeOf(entry)];
export const mainText = (entry: HookEntry) => String(entry.hook[mainOf(entry)?.field ?? ""] ?? "");

/** Empty values are left out, so Claude Code's own default counts. */
export function setField(entry: HookEntry, field: string, value: unknown): HookEntry {
  const { [field]: _, ...rest } = entry.hook;
  if (value === "" || value === null) return { ...entry, hook: rest };
  return { ...entry, hook: { ...entry.hook, [field]: value } };
}

/** What it was narrowed to means something else at another kind of moment. */
export const setEvent = (entry: HookEntry, event: string): HookEntry => ({
  ...entry,
  event,
  matcher: momentOf(event).filter === momentOf(entry.event).filter ? entry.matcher : null,
});

const everything = (matcher: string | null) => !matcher || matcher === "*";
const partsOf = (matcher: string | null) =>
  everything(matcher)
    ? []
    : matcher!
        .split(/[|,]/)
        .map((part) => part.trim())
        .filter(Boolean);

/** Null when it is written as a pattern, which ticks can't show. */
export function ticked(matcher: string | null, filter: Filter): string[] | null {
  const parts = partsOf(matcher);
  const choices = FILTER_CHOICES[filter] ?? [];
  const on = choices.filter(({ value }) => value.split("|").some((part) => parts.includes(part)));
  const known = choices.flatMap(({ value }) => value.split("|"));
  return parts.every((part) => known.includes(part)) ? on.map(({ value }) => value) : null;
}

export function tick(matcher: string | null, value: string, on: boolean): string | null {
  const names = value.split("|");
  const rest = partsOf(matcher).filter((part) => !names.includes(part));
  return (on ? [...rest, ...names] : rest).join("|") || null;
}

export function forText({ event, matcher }: HookEntry): string {
  const { filter } = momentOf(event);
  if (!filter || everything(matcher)) return "";
  const on = ticked(matcher, filter);
  const choices = FILTER_CHOICES[filter] ?? [];
  if (!on) return matcher!;
  return choices
    .filter(({ value }) => on.includes(value))
    .map(({ label }) => label.toLowerCase())
    .join(", ");
}

/** What it says while it runs, or else the start of its command. */
export function hookName(entry: HookEntry): string {
  const said = entry.hook.statusMessage;
  if (typeof said === "string" && said.trim()) return said.trim();
  const line = mainText(entry)
    .split("\n")
    .find((one) => one.trim());
  if (!line) return typeOf(entry) === "mcp_tool" ? `${entry.hook.tool ?? "A connector"}` : "New hook";
  return line.trim().length > 40 ? `${line.trim().slice(0, 39)}…` : line.trim();
}

export function askedWhen({ event, matcher }: AskedHook): string {
  if (!event) return "While it's used";
  const narrowed = forText({ file: "", event, matcher, hook: {} });
  return [momentTitle(event), narrowed].filter(Boolean).join(" · ");
}

export const placeLabel = (hook: FoundHook, project: string) =>
  hook.plugin ?? (hook.origin === "yours" ? "Yours" : hook.private ? "Private" : project);

export function hookProblem(entry: HookEntry): string | null {
  const main = mainOf(entry);
  return main && !mainText(entry).trim() ? "It needs something to run." : null;
}

export function hookGroups(hooks: Hook[]): { event: string; title: string; hooks: Hook[] }[] {
  const known = MOMENTS.map(({ event }) => event);
  const other = hooks.map(({ entry }) => entry.event).filter((event) => !known.includes(event));
  return [...known, ...new Set(other)]
    .map((event) => ({ event, title: momentTitle(event), hooks: hooks.filter(({ entry }) => entry.event === event) }))
    .filter((group) => group.hooks.length);
}

export interface HookStart {
  label: string;
  event: string;
  matcher: string | null;
  command: string;
  timeout: number;
}

export const HOOK_STARTS: HookStart[] = [
  {
    label: "Format files after edits",
    event: "PostToolUse",
    matcher: "Edit|Write",
    command: "$f = ($input | ConvertFrom-Json).tool_input.file_path\nnpx prettier --write --ignore-unknown $f",
    timeout: 60,
  },
  {
    label: "Stop a command",
    event: "PreToolUse",
    matcher: "Bash|PowerShell",
    command: [
      "$command = ($input | ConvertFrom-Json).tool_input.command",
      "if ($command -match 'git push.*\\bmain\\b') {",
      "  [Console]::Error.WriteLine('Pushing to main is off. Open a pull request.')",
      "  exit 2",
      "}",
    ].join("\n"),
    timeout: 10,
  },
  {
    label: "Run tests when Claude finishes",
    event: "Stop",
    matcher: null,
    command: [
      "if (($input | ConvertFrom-Json).stop_hook_active) { exit 0 }",
      "$result = npm test 2>&1 | Out-String",
      "if ($LASTEXITCODE -ne 0) {",
      "  [Console]::Error.WriteLine($result)",
      "  exit 2",
      "}",
    ].join("\n"),
    timeout: 300,
  },
  {
    label: "Play a sound when it needs me",
    event: "Notification",
    matcher: null,
    command: "[System.Media.SystemSounds]::Asterisk.Play()\nStart-Sleep 1",
    timeout: 10,
  },
];

export const startHook = (file: string, start?: HookStart): HookEntry => ({
  file,
  event: start?.event ?? "PostToolUse",
  matcher: start?.matcher ?? null,
  hook: {
    type: "command",
    command: start?.command ?? "",
    shell: "powershell",
    timeout: start?.timeout ?? 60,
    ...(start && { statusMessage: start.label }),
  },
});
