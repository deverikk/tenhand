import type { CommandLine } from "../session/protocol";
import { localPort } from "../terminal/links";

export type { CommandLine };

export interface SavedCommand extends CommandLine {
  name: string;
  /** Shows the preview once the address it prints answers. */
  preview: boolean;
  /** The one it always uses, for a command that doesn't name $PORT. */
  port?: number | null;
  /** The local address to open, when it isn't just the port's. */
  url?: string | null;
  stopOnArchive: boolean;
}

/** A command from the project's launch file. */
export interface LaunchCommand extends SavedCommand {
  /** Variables it sets that aren't copied, as they look like keys. */
  leftOut: string[];
  /** The folder it wants, when that isn't in the project. */
  outside: string | null;
}

export interface Suggested {
  launch: LaunchCommand[];
  problem: string | null;
  others: SavedCommand[];
}

export interface ListedCommand extends SavedCommand {
  /** Whether you said yes to exactly this line. */
  allowed: boolean;
  /** What ran under this name when you last said yes. */
  was: CommandLine | null;
}

export const NEW_COMMAND: SavedCommand = { name: "", command: "", folder: "", preview: false, stopOnArchive: true };

export const lineText = ({ command, folder }: CommandLine) => (folder ? `${command} · in ${folder}` : command);

export const matching = <T extends SavedCommand>(commands: T[], filter: string): T[] => {
  const words = filter.toLowerCase().split(/\s+/).filter(Boolean);
  return commands.filter((command) => {
    const said = `${command.name} ${lineText(command)} ${command.port ?? ""}`.toLowerCase();
    return words.every((word) => said.includes(word));
  });
};

/** For the palette: “Run tests”, and “Run API” when the name is more than a word. */
export const runTitle = (name: string) =>
  `Run ${/^\p{Lu}(?!\p{Lu})/u.test(name) ? name[0].toLowerCase() + name.slice(1) : name}`;

export function lasted(ms: number) {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

export const stoppedText = (ms: number, code: number | null) =>
  `stopped after ${lasted(ms)}${code === null ? "" : `, exit code ${code}`}`;

export const needsPort = (command: string) => /\$PORT(?!\w)|\$\{PORT\}/.test(command);

/** The port a command uses whatever the session's is. */
export const fixedPort = ({ command, port, url }: SavedCommand) =>
  needsPort(command) ? null : (port ?? (url ? localPort(url) : null));

/** Where a command should answer, from what is saved, what it printed and the port it was given. */
export function expectedAddress(command: SavedCommand | null, printed: string | null, given: number | null) {
  const fixed = command && fixedPort(command);
  if (command && fixed) {
    if (command.url && localPort(command.url) !== null) return { port: fixed, url: command.url };
    const same = printed && localPort(printed) === fixed;
    return { port: fixed, url: same ? printed : `http://localhost:${fixed}/` };
  }
  const port = printed ? localPort(printed) : command?.preview ? given : null;
  return port === null ? null : { port, url: printed ?? `http://localhost:${port}/` };
}

const TAKEN = [
  /EADDRINUSE\D*?(?:[\d.]+|\[?::\]?|localhost|\*)?:(\d{2,5})\b/i,
  /\bport:? (\d{2,5}) (?:is|was) (?:already )?(?:in use|taken|allocated|used)/i,
  /\baddress already in use\D*?(?:[\d.]+|\[?::\]?|localhost)?:(\d{2,5})\b/i,
];

/** The port a command couldn't have because something else uses it. */
export function takenPort(output: string): number | null {
  for (const pattern of TAKEN) {
    const port = pattern.exec(output)?.[1];
    if (port) return Number(port);
  }
  return null;
}

export const lastLine = (output: string) =>
  output
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => /[\p{L}\p{N}]/u.test(line))
    .at(-1) ?? "";
