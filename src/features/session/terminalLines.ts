import { lineCount } from "./attachments";

/** Lines whose secrets are covered, with what they said before. */
export interface Cover {
  shown: string;
  original: string;
}

export const MOST_LINES = 200;
const DOTS = "••••••••";
const FROM = { terminal: "from the terminal", page: "from the page" };
export type LinesFrom = keyof typeof FROM;

const BY_NAME =
  /((?:token|secret|passw(?:or)?d|pwd|passphrase|(?:api|access|private|secret)[_-]?key|authorization)["']?\s*[:=]\s*)(?:"[^"]*"|'[^']*'|(?:(?:bearer|basic)\s+)?[^\s,;&"']+)/gi;
const BY_OPTION = /(--?(?:token|password|secret|api-key)\s+)(?:"[^"]*"|'[^']*'|[^\s-]\S*)/gi;
const BEARER = /(\bbearer\s+)[\w.~+/=-]{8,}/gi;
const IN_ADDRESS = /(:\/\/[^\s/:@]*:)[^\s/@]+(?=@)/g;
const BY_SHAPE =
  /\b(?:sk-[\w-]{8,}|gh[opusr]_\w{8,}|github_pat_\w{8,}|glpat-[\w-]{8,}|xox[a-z]-[\w-]{8,}|npm_\w{20,}|AKIA[0-9A-Z]{12,}|AIza[\w-]{20,}|eyJ[\w-]{8,}\.[\w-]+(?:\.[\w-]*)?)/g;
const LONG_WORD = /\b[\w-]{32,}\b/g;

// Session ids and commit hashes are long too, but never mix upper and lower case.
const looksRandom = (word: string) => /[a-z]/.test(word) && /[A-Z]/.test(word) && /\d/.test(word);

const coverLine = (line: string) =>
  line
    .replace(BY_NAME, `$1${DOTS}`)
    .replace(BY_OPTION, `$1${DOTS}`)
    .replace(BEARER, `$1${DOTS}`)
    .replace(IN_ADDRESS, `$1${DOTS}`)
    .replace(BY_SHAPE, DOTS)
    .replace(LONG_WORD, (word) => (looksRandom(word) ? DOTS : word));

/** Covers what looks like a key or password. */
export function cover(text: string): string {
  let inKey = false;
  return text
    .split("\n")
    .map((line) => {
      if (/-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(line)) {
        inKey = true;
        return line;
      }
      if (/-----END [A-Z ]*PRIVATE KEY-----/.test(line)) inKey = false;
      return inKey && line.trim() ? DOTS : coverLine(line);
    })
    .join("\n");
}

/** What goes in the message: at most the lines that fit, with secrets covered. */
export function takeLines(text: string): { text: string; covers: Cover[] } {
  const shown = cutMiddle(cover(text));
  const originals = cutMiddle(text).split("\n");
  const covers = shown
    .split("\n")
    .map((line, index) => ({ shown: line, original: originals[index] }))
    .filter((line) => line.shown !== line.original);
  return { text: shown, covers };
}

/**
 * Brings covered lines back. One that was changed since stays covered, and so do equal ones when some
 * of them are gone, as nothing tells which is which.
 */
export function uncover(text: string, covers: readonly Cover[]): string {
  const lines = text.split("\n");
  const count = (all: string[], line: string) => all.filter((other) => other === line).length;
  const shown = covers.map((line) => line.shown);
  const left = covers.filter((line) => count(lines, line.shown) === count(shown, line.shown));
  return lines
    .map((line) => {
      const at = left.findIndex((other) => other.shown === line);
      return at < 0 ? line : left.splice(at, 1)[0].original;
    })
    .join("\n");
}

/** Leaves out the middle of long output, where its start and end say the most. */
export function cutMiddle(text: string, most = MOST_LINES): string {
  const lines = text.split("\n");
  if (lines.length <= most) return text;
  const left = lines.length - most;
  const head = lines.slice(0, Math.ceil(most / 2));
  return [
    ...head,
    `[${left} ${left === 1 ? "line" : "lines"} left out here]`,
    ...lines.slice(lines.length - Math.floor(most / 2)),
  ].join("\n");
}

export const linesFrom = (about: string | undefined): LinesFrom | undefined =>
  (Object.keys(FROM) as LinesFrom[]).find((from) => about?.endsWith(FROM[from]));

/** What the tile says: the terminal's name with how many lines, and whether something is covered. */
export function terminalTile(
  tile: string,
  text: string,
  from: LinesFrom = "terminal",
): { name: string; about: string } {
  const count = lineCount(text);
  const covered = text.split(DOTS).length - 1;
  return {
    name: `${tile.replace(/, \d+ lines?$/, "")}, ${count} ${count === 1 ? "line" : "lines"}`,
    about: covered ? `${covered} covered, ${FROM[from]}` : FROM[from],
  };
}
