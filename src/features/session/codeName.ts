import { diffLines } from "diff";
import { parseFileRef, type FileRef } from "./fileRefs";

const EXTENSIONS: Record<string, string> = {
  bash: "sh",
  shell: "sh",
  zsh: "sh",
  console: "txt",
  "c++": "cpp",
  csharp: "cs",
  "c#": "cs",
  javascript: "js",
  typescript: "ts",
  python: "py",
  rust: "rs",
  markdown: "md",
  powershell: "ps1",
  yaml: "yml",
  ruby: "rb",
  kotlin: "kt",
  golang: "go",
  text: "txt",
  plaintext: "txt",
  mermaid: "mmd",
  latex: "tex",
};

const KNOWN =
  /^(c|h|cpp|cs|css|scss|less|diff|patch|go|html|ini|java|js|jsx|json|jsonc|json5|md|ps1|py|php|rb|rs|sh|sql|svg|swift|kt|lua|toml|ts|tsx|txt|vue|svelte|xml|yml|bat|cmd|csv|graphql|proto|dart|r|tex|mmd)$/;

export function extensionFor(language: string): string {
  const name = language.toLowerCase();
  return EXTENSIONS[name] ?? (KNOWN.test(name) ? name : "txt");
}

const COMMENT = /^\s*(?:\/\/|#|--|;|%|<!--|\/\*)\s*(\S+?)\s*(?:-->|\*\/)?\s*$/;
const LABELLED = /(?:^|\s)(?:title|file|filename|path)=(?:"([^"]+)"|'([^']+)'|(\S+))/i;
/** The path of a file, not of a folder or a version such as v1.2. */
const FILE = /(?:^|[\\/])[^\\/]*\.[A-Za-z][\w-]*$/;

function fileIn(text: string | undefined): FileRef | null {
  const ref = text && !/\s/.test(text.trim()) ? parseFileRef(text) : null;
  return ref && FILE.test(ref.path) ? ref : null;
}

const firstLine = (code: string) => code.slice(0, code.indexOf("\n") + 1 || undefined);
const commented = (code: string) => fileIn(COMMENT.exec(firstLine(code).trimEnd())?.[1]);

/**
 * The file a code block says it is for: beside its language, in a comment on its first line, or
 * as the only words of the paragraph above it.
 */
export function namedFile(info: string, code: string, above?: string): FileRef | null {
  const [language = "", ...rest] = info.trim().split(/\s+/);
  const labelled = LABELLED.exec(info)?.slice(1).find(Boolean);
  // Such as ts:src/app.ts, or 12:40:src/app.ts for some lines of it.
  const joined = /^(?:\d+:\d+:|[a-z]\w*:)([^:].*)$/i.exec(language)?.[1];
  return (
    fileIn(labelled) ??
    fileIn(joined) ??
    fileIn(/[\\/.]/.test(language) ? language : undefined) ??
    rest.map((word) => fileIn(word)).find(Boolean) ??
    commented(code) ??
    fileIn(above?.trim().replace(/^(?:file:\s*)?[*_`]+|[*_`:]+$/gi, ""))
  );
}

export const languageOf = (info: string) => {
  const word = info.trim().split(/\s+/)[0]?.toLowerCase() ?? "";
  const alone = /^([a-z+#]+):\S/.exec(word)?.[1] ?? word;
  return fileIn(alone) || /^\d+:/.test(alone) ? (/\.([a-z]\w*)$/.exec(alone)?.[1] ?? "") : alone;
};

const linesOf = (text: string) => text.match(/[^\n]*\n/g) ?? [];
const firstWord = (line: string) => /\w+/.exec(line)?.[0];

/** How many lines, going away from the part both have, are the same line written differently. */
function rewritten(old: string[], now: string[]): number {
  let count = 0;
  while (count < old.length && count < now.length) {
    const word = firstWord(old[count]);
    if (!word || word !== firstWord(now[count])) break;
    count++;
  }
  return count;
}

/**
 * The file as it would be with the code in its place. What comes before and after the code isn't
 * mentioned by it, so that stays. Null when they have nothing in common.
 */
export function placedIn(file: string, code: string): string | null {
  const text = file.replaceAll("\r\n", "\n");
  const own = code.replaceAll("\r\n", "\n").replace(/\n*$/, "\n");
  const written = commented(own) && firstLine(own) !== firstLine(text) ? own.slice(firstLine(own).length) : own;
  const parts = diffLines(text.endsWith("\n") || !text ? text : `${text}\n`, written);
  const same = (part: (typeof parts)[number]) => !part.added && !part.removed;
  if (!parts.some((part) => same(part) && /\w/.test(part.value))) return null;
  const lines = (some: typeof parts, kind: "added" | "removed") =>
    some.flatMap((part) => (part[kind] ? linesOf(part.value) : []));
  const head = parts.slice(0, parts.findIndex(same));
  const tail = parts.slice(parts.map(same).lastIndexOf(true) + 1);
  const before = lines(head, "removed").reverse();
  const after = lines(tail, "removed");
  const placed = [
    ...before.slice(rewritten(before, lines(head, "added").reverse())).reverse(),
    written,
    ...after.slice(rewritten(after, lines(tail, "added"))),
  ].join("");
  return text.endsWith("\n") ? placed : placed.replace(/\n$/, "");
}
