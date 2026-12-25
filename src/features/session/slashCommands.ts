import type { CommandOption } from "./protocol";

export interface SlashCommand extends CommandOption {
  source: "" | "Project" | "Yours" | "Plugin";
}

export interface CommandGroup {
  title: "Commands" | "Skills";
  commands: SlashCommand[];
}

/** Commands that open something in Tenhand instead of being sent. */
export type OwnCommand = "context" | "model" | "clear" | "permissions" | "help" | "handoff";

const own = (name: OwnCommand, description: string): SlashCommand => ({
  name,
  description,
  hint: "",
  aliases: [],
  builtin: true,
  source: "",
});

const OWN: SlashCommand[] = [
  own("context", "Show what fills Claude's memory right now"),
  own("model", "Choose the model and how hard it thinks"),
  own("clear", "Start a new session; this one stays in the list"),
  own("handoff", "Go on in a fresh session, with a summary of this one"),
  own("permissions", "Choose what Claude may do without asking"),
  own("help", "Show the keyboard shortcuts"),
];

const WORDS: Record<string, { description: string; hint?: string }> = {
  compact: { description: "Shorten the conversation to make room", hint: "[what to keep]" },
  init: { description: "Write a CLAUDE.md for this project" },
  "code-review": { description: "Look for bugs in your changes, a pull request or a file" },
  "security-review": { description: "Look for security problems in your changes" },
  simplify: { description: "Tidy up the changed code and fix what it finds" },
};

// These change Claude Code's own terminal, or have a place in Tenhand already.
const HIDDEN = new Set([
  "advisor",
  "agents",
  "auto-mode-setup",
  "autocompact",
  "color",
  "config",
  "design-consent",
  "design-revoke",
  "effort",
  "extra-usage",
  "fast",
  "focus",
  "heapdump",
  "import",
  "list-agents",
  "mcp",
  "output-style",
  "plugin-authoring",
  "reload-plugins",
  "reload-skills",
  "rename",
  "skill-doctor",
  "usage",
  "usage-credits",
  "workflow-launch-exec",
]);

export const ownCommand = (text: string, offered: readonly OwnCommand[]): OwnCommand | undefined =>
  offered.find((name) => text.trim() === `/${name}`);

/** `sources` says where a skill is kept, by what is typed for it. */
export function slashCommands(
  found: CommandOption[],
  sources: ReadonlyMap<string, SlashCommand["source"]>,
  offered: readonly OwnCommand[],
): SlashCommand[] {
  const theirs = found
    .filter(
      ({ name, builtin }) =>
        !builtin || !(HIDDEN.has(name) || name.startsWith("_") || OWN.some((o) => o.name === name)),
    )
    .map((command): SlashCommand => {
      if (command.builtin) return { ...command, ...WORDS[command.name], source: "" };
      const plugin = [command.name, ...command.aliases].some((name) => name.includes(":"));
      return {
        ...command,
        description: command.description.replace(/^\([\w-]+\) /, ""),
        source: sources.get(command.name) ?? (plugin ? "Plugin" : ""),
      };
    });
  const taken = new Set(theirs.map(({ name }) => name));
  return [...OWN.filter(({ name }) => offered.includes(name as OwnCommand) && !taken.has(name)), ...theirs];
}

const score = ({ name, aliases }: SlashCommand, word: string): number | null => {
  const short = name.slice(name.indexOf(":") + 1);
  if (name.startsWith(word) || short.startsWith(word)) return 0;
  if (name.includes(word)) return 1;
  return aliases.some((alias) => alias.toLowerCase().startsWith(word)) ? 2 : null;
};

const FIRST = ["compact", "context"];
const SOURCES = ["Project", "Yours", "Plugin", ""];

export function matchCommands(commands: SlashCommand[], typed: string): CommandGroup[] {
  const word = typed.toLowerCase();
  const scored = commands
    .map((command) => ({ command, score: score({ ...command, name: command.name.toLowerCase() }, word) }))
    .filter((entry): entry is { command: SlashCommand; score: number } => entry.score !== null)
    .sort(
      (a, b) =>
        a.score - b.score ||
        Number(FIRST.includes(b.command.name)) - Number(FIRST.includes(a.command.name)) ||
        SOURCES.indexOf(a.command.source) - SOURCES.indexOf(b.command.source) ||
        a.command.name.localeCompare(b.command.name),
    );
  const groups = (["Commands", "Skills"] as const).map((title) => {
    const mine = scored.filter(({ command }) => command.builtin === (title === "Commands"));
    return { title, best: mine[0]?.score ?? Infinity, commands: mine.map(({ command }) => command) };
  });
  return groups
    .filter(({ commands }) => commands.length)
    .sort((a, b) => a.best - b.best)
    .map(({ title, commands }) => ({ title, commands }));
}

function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    row = next;
  }
  return row[b.length];
}

/** The command that was probably meant by a name that isn't there. */
export function closestCommand(commands: SlashCommand[], typed: string): SlashCommand | null {
  const word = typed.toLowerCase();
  const allowed = word.length < 3 ? 0 : word.length < 6 ? 1 : 2;
  let best: { command: SlashCommand; off: number } | null = null;
  for (const command of commands) {
    const name = command.name.toLowerCase();
    const off = Math.min(distance(name, word), distance(name.slice(name.indexOf(":") + 1), word));
    if (off <= allowed && off < (best?.off ?? Infinity)) best = { command, off };
  }
  return best?.command ?? null;
}

/** The command being typed at the start of a message, up to the next space. */
export function slashWord(text: string, caret: number): { typed: string; end: number } | null {
  const token = /^\/\S*/.exec(text)?.[0];
  if (!token || caret < 1 || caret > token.length) return null;
  return { typed: token.slice(1), end: token.length };
}

/** The command a message begins with, and what to show after it while nothing else is typed. */
export function startedCommand(commands: SlashCommand[], text: string) {
  const name = /^\/(\S+)/.exec(text)?.[1];
  const command = commands.find((one) => one.name === name || (name && one.aliases.includes(name)));
  if (!name || !command) return null;
  return { length: name.length + 1, ghost: text === `/${name} ` ? command.hint : "" };
}
