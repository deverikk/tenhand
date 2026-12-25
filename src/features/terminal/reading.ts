import { cover, MOST_LINES } from "../session/terminalLines";

/** Names Claude can tell apart: the second of the same name gets a number. */
export function distinctNames(names: string[]): string[] {
  const taken = new Set<string>();
  return names.map((name) => {
    let distinct = name;
    for (let number = 2; taken.has(distinct); number++) distinct = `${name} (${number})`;
    taken.add(distinct);
    return distinct;
  });
}

/** Whether a program waits for a password, which shouldn't be read while it is typed. */
export const asksForPassword = (output: string) =>
  /(?:password|passphrase|passcode|\bpin\b|token|secret|key)[^\n]{0,60}[:?>]\s*$/i.test(
    output.trimEnd().split("\n").at(-1) ?? "",
  );

/** What Claude gets: the end of the output, with what looks like a key covered. */
export function lastLines(output: string, asked = MOST_LINES): string {
  const lines = output.split("\n");
  const most = Math.max(1, Math.min(MOST_LINES, Math.floor(asked) || MOST_LINES));
  // Covered first, as a key can start above the lines that are read.
  return cover(output).split("\n").slice(-Math.min(most, lines.length)).join("\n");
}

export const linesRead = (count: number) => (count === 1 ? "the last line" : `the last ${count} lines`);
