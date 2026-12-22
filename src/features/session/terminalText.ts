export interface TerminalSpan {
  text: string;
  /** Classes for the colours a program asked for, or empty for plain text. */
  style: string;
}

const COLORS = ["black", "red", "green", "yellow", "blue", "magenta", "cyan", "white"];

// Colours are kept; every other sequence moves a cursor or sets a title, which a log can't show.
const SEQUENCES =
  /\u001b\[([\d;:<=>?]*)([ -/]*[@-~])|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)|\u001b[ -/]*[0-~]|[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;

interface Style {
  color: string;
  bold: boolean;
  dim: boolean;
}

function applyCodes(style: Style, codes: number[]) {
  for (let i = 0; i < codes.length; i++) {
    const code = codes[i];
    if (code === 0) Object.assign(style, { color: "", bold: false, dim: false });
    else if (code === 1) style.bold = true;
    else if (code === 2) style.dim = true;
    else if (code === 22) style.bold = style.dim = false;
    else if (code >= 30 && code <= 37) style.color = COLORS[code - 30];
    else if (code >= 90 && code <= 97) style.color = code === 90 ? "grey" : COLORS[code - 90];
    else if (code === 39) style.color = "";
    else if (code === 38 || code === 48) {
      const indexed = codes[i + 1] === 5;
      if (code === 38) style.color = (indexed && COLORS[codes[i + 2]]) || "";
      i += indexed ? 2 : 4;
    }
  }
}

const classes = ({ color, bold, dim }: Style) =>
  [color && `ansi-${color}`, bold && "ansi-bold", dim && "ansi-dim"].filter(Boolean).join(" ");

export function terminalSpans(text: string): TerminalSpan[] {
  const spans: TerminalSpan[] = [];
  const style: Style = { color: "", bold: false, dim: false };
  const push = (part: string) => {
    if (!part) return;
    const now = classes(style);
    const last = spans.at(-1);
    if (last?.style === now) last.text += part;
    else spans.push({ text: part, style: now });
  };
  let at = 0;
  for (const match of text.matchAll(SEQUENCES)) {
    push(text.slice(at, match.index));
    at = match.index + match[0].length;
    if (match[2] === "m") applyCodes(style, match[1].split(/[;:]/).map(Number));
  }
  push(text.slice(at));
  return spans;
}

export const plainText = (text: string) => text.replace(SEQUENCES, "");

/** The lines a terminal would end up showing: a progress bar that redraws its line counts once. */
export function terminalLines(output: string): string[] {
  const text = output.replace(/\r+\n/g, "\n").replace(/\s+$/, "");
  if (!text) return [];
  return text.split("\n").map((line) => (line.includes("\r") ? (line.split("\r").filter(Boolean).at(-1) ?? "") : line));
}
