export interface Shell {
  id: string;
  name: string;
  wsl: boolean;
}

export interface TerminalSettings {
  shell: string;
  textSize: number;
  askBeforeClosing: boolean;
  copyOnSelect: boolean;
}

export const POWERSHELL = "powershell";
export const TEXT_SIZES = [10, 11, 12, 13, 14, 16, 18];

const DEFAULTS: TerminalSettings = { shell: POWERSHELL, textSize: 12, askBeforeClosing: true, copyOnSelect: false };

export function parseTerminal(raw: string | null): TerminalSettings {
  let stored: Partial<TerminalSettings> = {};
  try {
    stored = JSON.parse(raw ?? "{}") ?? {};
  } catch {
    // A damaged value falls back to the defaults.
  }
  return {
    shell: typeof stored.shell === "string" && stored.shell ? stored.shell : DEFAULTS.shell,
    textSize: TEXT_SIZES.includes(stored.textSize as number) ? (stored.textSize as number) : DEFAULTS.textSize,
    askBeforeClosing:
      typeof stored.askBeforeClosing === "boolean" ? stored.askBeforeClosing : DEFAULTS.askBeforeClosing,
    copyOnSelect: stored.copyOnSelect === true,
  };
}

const NAMES: Record<string, string> = { powershell: "PowerShell", "git-bash": "Git Bash", cmd: "Command Prompt" };

export const isWsl = (shell: string) => shell.startsWith("wsl:");

/** Works for a shell that isn't on this computer anymore too. */
export const shellName = (shell: string) => NAMES[shell] ?? (isWsl(shell) ? shell.slice(4) : shell);

/** The chosen shell while it's on this computer, else PowerShell, which always is. */
export const defaultShell = (chosen: string, found: Shell[] | null) =>
  !found || found.some((shell) => shell.id === chosen) ? chosen : POWERSHELL;

/** Where Linux sees a Windows folder, or null for one it reaches another way. */
export function mountedPath(path: string): string | null {
  const [, drive, rest] = /^([a-z]):[\\/]*(.*)$/i.exec(path) ?? [];
  return drive ? `/mnt/${drive.toLowerCase()}/${rest.replaceAll("\\", "/")}`.replace(/\/$/, "") : null;
}
