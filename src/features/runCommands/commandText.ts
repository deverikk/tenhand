export interface CommandLine {
  command: string;
  /** Inside the worktree; empty is the worktree itself. */
  folder: string;
}

export interface SavedCommand extends CommandLine {
  name: string;
  /** Shows the preview once the address it prints answers. */
  preview: boolean;
  stopOnArchive: boolean;
}

export interface ListedCommand extends SavedCommand {
  /** Whether you said yes to exactly this line. */
  allowed: boolean;
  /** What ran under this name when you last said yes. */
  was: CommandLine | null;
}

export const NEW_COMMAND: SavedCommand = { name: "", command: "", folder: "", preview: false, stopOnArchive: true };

export const lineText = ({ command, folder }: CommandLine) => (folder ? `${command} · in ${folder}` : command);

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
