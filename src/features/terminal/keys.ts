export type TerminalKey = "app" | "copy" | "paste" | "find" | "send" | "shell";

type KeyLike = Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "shiftKey" | "altKey" | "metaKey">;

/**
 * Who handles a key while the terminal has focus. The shell gets everything except the palette,
 * the terminal toggle and F6, plus copy, paste and find as in Windows Terminal, and sending a selection to Claude.
 */
export function terminalKey(e: KeyLike, hasSelection: boolean): TerminalKey {
  if (e.key === "F6") return "app";
  if (!e.ctrlKey || e.altKey || e.metaKey) return "shell";
  if (e.code === "Backquote") return "app";
  if (e.key === "Enter" && e.shiftKey && hasSelection) return "send";
  const key = e.key.toLowerCase();
  if (key === "k" && !e.shiftKey) return "app";
  if (key === "c") return e.shiftKey || hasSelection ? "copy" : "shell";
  if (key === "v") return "paste";
  if (key === "f" && !e.shiftKey) return "find";
  return "shell";
}

export const lineCount = (text: string) => text.replace(/\r?\n$/, "").split(/\r?\n/).length;

/** What xterm answers or reports to a program by itself, such as the cursor's place or a change of focus. */
export const isReply = (data: string) => /^\x1b(\[[?>]?[\d;]*[cRn]|\[[IO]$|[\]P])/.test(data);

/** Terminal text without the blanks that fill its lines or stand around it. */
export const tidyLines = (text: string) =>
  text
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .join("\n")
    .replace(/^\n+|\n+$/g, "");
