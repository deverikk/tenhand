import { mix } from "../terminal/theme";

const ANSI = ["Black", "Red", "Green", "Yellow", "Blue", "Magenta", "Cyan", "White"] as const;
type Ansi = (typeof ANSI)[number];

export type ColorName =
  | "background"
  | "surface"
  | "sunken"
  | "codeBackground"
  | "text"
  | "mutedText"
  | "faintText"
  | "accent"
  | "button"
  | "buttonText"
  | "danger"
  | "added"
  | "merged"
  | `syntax${"Keyword" | "String" | "Number" | "Title" | "Type" | "Attribute" | "Comment"}`
  | `terminal${Ansi | `Bright${Ansi}`}`;

const SYNTAX = {
  syntaxKeyword: "--syn-keyword",
  syntaxString: "--syn-string",
  syntaxNumber: "--syn-number",
  syntaxTitle: "--syn-title",
  syntaxType: "--syn-type",
  syntaxAttribute: "--syn-attr",
  syntaxComment: "--syn-comment",
} as const;

const whole = (color: string) => mix(color, color, 1);

/** A theme as Tenhand's own variables. What it leaves out is made from what it has, or stays as in its base. */
export function themeVariables(colors: Partial<Record<ColorName, string>>): Record<string, string> {
  const { background = "#000", surface = "#000", text = "#fff", mutedText = text, accent = text } = colors;
  const { danger, added, merged } = colors;
  const all: Record<string, string | undefined> = {
    "--chrome": background,
    "--ground": background,
    "--surface": surface,
    "--surface-sunk": colors.sunken ?? mix(text, surface, 0.06),
    "--code": colors.codeBackground ?? mix(background, surface, 0.5),
    "--text": text,
    "--text-2": mutedText,
    "--text-3": colors.faintText ?? mix(mutedText, surface, 0.75),
    "--primary": colors.button ?? text,
    "--on-primary": colors.buttonText ?? surface,
    "--focus": accent,
    "--accent-tint": mix(accent, surface, 0.1),
    "--accent-line": mix(accent, surface, 0.45),
    "--accent-text": mix(accent, text, 0.75),
    "--track": mix(text, surface, 0.2),
    "--danger": danger,
    "--bad": danger,
    "--added": added,
    "--merged": merged,
  };
  for (const [name, variable] of Object.entries(SYNTAX)) all[variable] = colors[name as keyof typeof SYNTAX];
  for (const name of ANSI) {
    all[`--terminal-${name.toLowerCase()}`] = colors[`terminal${name}`];
    all[`--terminal-bright${name}`] = colors[`terminalBright${name}`];
  }
  const set = Object.entries(all).filter((entry): entry is [string, string] => !!entry[1]);
  return Object.fromEntries(set.map(([name, color]) => [name, whole(color)]));
}
