export const LONGEST_LINE = 2000;

// Control, format (bidirectional and zero-width), private and unassigned characters, line and
// paragraph separators, and every other character that draws nothing.
const UNSEEN = /[\p{C}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u2800]/u;
const ODD_SPACE = /(?! )\p{Zs}/u;
// Blanks can push the end of a line out of sight.
const LONG_GAP = / {20,}/;

/**
 * The line as it may be typed at a prompt without running, or why it can't be. Nothing is taken out
 * of the middle, as what is left could mean something else.
 */
export function typedLine(text: string): { line: string } | { problem: string } {
  const line = text.trim();
  if (!line) return { problem: "There is nothing to type in." };
  if (line.length > LONGEST_LINE) return { problem: `The command is longer than ${LONGEST_LINE} characters.` };
  if (UNSEEN.test(line) || ODD_SPACE.test(line) || LONG_GAP.test(line)) {
    return {
      problem:
        "The command has to be one line of characters the user can see: no line breaks, tabs, control or invisible characters, or long gaps.",
    };
  }
  return { line };
}

/** Shows what a line would otherwise hide, such as a character that turns the text around. */
export const revealed = (text: string) =>
  text.replace(new RegExp(`(?!\\n)${UNSEEN.source}`, "gu"), (hidden) => `\\u{${hidden.codePointAt(0)!.toString(16)}}`);
