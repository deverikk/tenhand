export interface Variable {
  name: string;
  value: string;
}

/** A variable as the panel shows it. Its value stays away while it's hidden. */
export interface ShownVariable {
  name: string;
  value: string | null;
}

const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const LINE = /^\s*(?:export\s+)?([^=\s#]+)\s*=[^\S\n]*(.*)$/;

/** What is wrong with a name, or null. An empty one isn't wrong yet. */
export function nameProblem(name: string): string | null {
  if (!name) return null;
  if (name.toUpperCase() === "PORT") return "Tenhand gives each worktree its own PORT, so it can't be set here.";
  if (NAME.test(name)) return null;
  const joined = name.replace(/[^A-Za-z0-9_]+/g, "_").replace(/^_+|_+$/g, "");
  const better = /^\d/.test(joined) ? `_${joined}` : joined;
  const rule = /^\d/.test(name) ? "A name can't start with a number." : "Use letters, numbers and _ only.";
  return NAME.test(better) && better.toUpperCase() !== "PORT" ? `${rule} ${better} would work.` : rule;
}

const ESCAPES: Record<string, string> = { n: "\n", r: "\r", t: "\t" };

function plainValue(text: string) {
  const comment = text.search(/(^|\s)#/);
  return (comment < 0 ? text : text.slice(0, comment)).trim();
}

export interface ParsedEnv {
  found: Variable[];
  /** Lines that can't be used, by what stands there for a name. */
  skipped: string[];
}

/** Reads the text of a .env file. The last of two lines with the same name counts, as it does in programs. */
export function parseEnv(text: string): ParsedEnv {
  const found = new Map<string, Variable>();
  const skipped: string[] = [];
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  for (let at = 0; at < lines.length; at++) {
    const line = lines[at]!;
    if (!line.trim() || line.trimStart().startsWith("#")) continue;
    const [, name, start] = LINE.exec(line) ?? [];
    if (name === undefined || start === undefined) {
      skipped.push("A line without a name");
      continue;
    }
    const quote = /^["'`]/.exec(start)?.[0];
    let value = plainValue(start);
    if (quote) {
      const rest = [start.slice(1), ...lines.slice(at + 1)].join("\n");
      const end = new RegExp(quote === '"' ? String.raw`^((?:[^"\\]|\\[^])*)"` : `^([^${quote}]*)${quote}`).exec(rest);
      if (end) {
        value = end[1]!;
        at += value.split("\n").length - 1;
        if (quote === '"') value = value.replace(/\\([nrt"\\])/g, (_, char: string) => ESCAPES[char] ?? char);
      }
    }
    if (nameProblem(name)) skipped.push(name);
    else {
      found.delete(name.toUpperCase());
      found.set(name.toUpperCase(), { name, value });
    }
  }
  return { found: [...found.values()], skipped };
}

/** Whether pasted text is several variables rather than one name or value. */
export function isEnvText(text: string) {
  const { found, skipped } = parseEnv(text);
  return found.length + skipped.length > 1 && !skipped.includes("A line without a name");
}

const same = (one: string, other: string) => one.toUpperCase() === other.toUpperCase();

export const replaced = (variables: { name: string }[], known: { name: string }[]) =>
  variables.filter(({ name }) => known.some((other) => same(name, other.name)));

export function savedText(added: number, changed: number) {
  if (!changed) return `${added} added`;
  return added ? `${added} added, ${changed} changed` : `${changed} changed`;
}
