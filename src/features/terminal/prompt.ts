import type { Terminal } from "@xterm/xterm";

// How shells and their usual themes end a prompt, or begin one that ends with the folder.
const PROMPT = /[>$#❯➜λ»›\u{e0b0}-\u{e0d4}]\s*$|(?<!\d)%\s*$|^\s*[❯➜λ]\s/u;
const ASKS = /[?:]\s*[>$#%]?\s*$|\b(?:password|passphrase|pin)\s*[>$#%]\s*$/i;

/** Whether the line up to the cursor is a shell's prompt, where typed text waits for Enter. */
export const atPrompt = (line: string) => PROMPT.test(line) && !ASKS.test(line);

/** The line the cursor is on, up to it, or null while a program has the whole screen. */
export function beforeCursor({ buffer: { active } }: Pick<Terminal, "buffer">): string | null {
  if (active.type !== "normal") return null;
  let row = active.baseY + active.cursorY;
  let line = active.getLine(row);
  let text = line?.translateToString(false, 0, active.cursorX) ?? null;
  // A long folder pushes the end of the prompt to the next row.
  while (text !== null && line?.isWrapped && row > 0) {
    line = active.getLine(--row);
    text = (line?.translateToString(false) ?? "") + text;
  }
  return text;
}
