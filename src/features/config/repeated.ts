import { cover } from "../session/terminalLines";

/** A message you typed, and the session it was in. */
export interface Typed {
  session: string;
  text: string;
}

export interface Repeated {
  /** Stays the same while the wording changes little, to remember what you don't want to see. */
  key: string;
  line: string;
  said: string[];
  sessions: number;
}

const LONGEST = 160;
const MOST_SAID = 3;
const ALIKE = 0.5;

const LEAD =
  /^(?:[-*>•]\s+|\d+[.)]\s+)?(?:(?:no|nope|ok|okay|and|also|but|so|again|please|pls|hey|claude|like i said)\b[\s,:]*)*/i;
const NOT = /^(?:don'?t|do not|never|stop|avoid|no more|quit)\b/i;
const ORDER =
  /^(?:always|make sure|be sure|remember|prefer|only|keep|use\b.*\b(?:instead|not|rather than|never)\b|we (?:always|never|don'?t|do not|use|prefer)\b|i (?:always|never|don'?t want|prefer)\b)/i;
const FILLER = new Set(
  "a an and any are as at be but by can do does don dont for from have i if in is it its just make me more my never no not of on or please remember so stop sure that the then there these this those to up use using want we when will with you your always avoid only quit instead rather than prefer keep be".split(
    " ",
  ),
);

/** The sentence without what surrounds it, or null when it doesn't say how to work. */
function order(sentence: string): string | null {
  const text = sentence.replace(LEAD, "").replaceAll("’", "'").replace(/\s+/g, " ").trim();
  return text.length <= LONGEST && (NOT.test(text) || ORDER.test(text)) ? text : null;
}

const stem = (word: string) => word.replace(/(?:ing|ed|es|s)$/, (end) => (word.length - end.length > 2 ? "" : end));

function meaning(text: string): Set<string> {
  const words =
    text
      .toLowerCase()
      .replaceAll("'", "")
      .match(/[\p{L}\p{N}][\p{L}\p{N}./_-]*/gu) ?? [];
  return new Set(
    words
      .map((word) => word.replace(/[./_-]+$/, ""))
      .filter((word) => !FILLER.has(word))
      .map(stem),
  );
}

const shared = (one: Set<string>, other: Set<string>) => [...one].filter((word) => other.has(word)).length;

function alike(one: Set<string>, other: Set<string>): boolean {
  const both = shared(one, other);
  return both > 0 && both / (one.size + other.size - both) >= ALIKE;
}

/** Whether a line of the instructions already says it. */
const isCovered = (words: Set<string>, instructions: Set<string>[]) =>
  instructions.some((line) => shared(words, line) / words.size >= 0.8);

const asLine = (text: string) => {
  const line = `${text[0].toUpperCase()}${text.slice(1)}`.replace(/^Dont\b/, "Don't").replace(/[\s,;:!.]+$/, "");
  return /[?)`"]$/.test(line) ? line : `${line}.`;
};

/** What you told Claude in more than one session and the instructions don't say yet, the most frequent first. */
export function repeatedCorrections(messages: Typed[], instructions: string[], hidden: string[] = []): Repeated[] {
  const known = instructions.flatMap((text) => text.split("\n").map(meaning)).filter((words) => words.size);
  const groups: { not: boolean; words: Set<string>; said: Typed[] }[] = [];
  for (const { session, text } of messages) {
    for (const sentence of text.split(
      /\n|[.!?;](?=\s|$)|,\s+(?=(?:and |but |please )*(?:don'?t|do not|never|always|use)\b)/i,
    )) {
      const said = order(sentence);
      if (!said || cover(said) !== said) continue;
      const words = meaning(said);
      if (!words.size) continue;
      const not = NOT.test(said) || /^(?:we|i) (?:never|don'?t|do not)/i.test(said);
      const group = groups.find((one) => one.not === not && alike(one.words, words));
      if (group) group.said.push({ session, text: said });
      else groups.push({ not, words, said: [{ session, text: said }] });
    }
  }
  return groups
    .map(({ not, words, said }) => ({
      key: `${not ? "not " : ""}${[...words].sort().join(" ")}`,
      words,
      line: asLine(said[0].text),
      said: [...new Set(said.map((one) => one.text))].slice(0, MOST_SAID),
      sessions: new Set(said.map((one) => one.session)).size,
    }))
    .filter(({ key, words, sessions }) => sessions > 1 && !hidden.includes(key) && !isCovered(words, known))
    .sort((a, b) => b.sessions - a.sessions)
    .map(({ key, line, said, sessions }) => ({ key, line, said, sessions }));
}

/** The file's text with the lines as a list at its end. */
export function withLines(text: string, lines: string[]): string {
  const kept = text.trimEnd();
  const list = lines.map((line) => `- ${line.trim()}`).join("\n");
  const inList = /(?:^|\n)[-*] [^\n]*$/.test(kept);
  return `${kept}${kept ? (inList ? "\n" : "\n\n") : ""}${list}\n`;
}
