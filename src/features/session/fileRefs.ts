import type { MarkdownIt, Token } from "markdown-it";

/** A place in a file as written in a reply, such as src/app.ts:42. */
export interface FileRef {
  path: string;
  line: number | null;
  endLine: number | null;
}

const PLACE = /^(.*?)(?::(\d+)(?::\d+)?(?:-(\d+))?|#L(\d+)(?:C\d+)?(?:-L?(\d+))?)?$/;
const NOT_IN_PATHS = /[<>"|?*\n\r\t]|:\/\//;
const HAS_EXTENSION = /(?:^|[^.\\/])\.[A-Za-z][\w-]*$/;
const DOTFILE = /(?:^|[\\/])\.[A-Za-z][\w.-]*$/;
const MAX_PATH = 260;

const number = (text: string | undefined) => (text ? Number(text) : null);

export function parseFileRef(text: string): FileRef | null {
  if (text.length > MAX_PATH + 20 || NOT_IN_PATHS.test(text)) return null;
  const match = PLACE.exec(text.trim());
  if (!match?.[1]) return null;
  const path = match[1];
  // A network path would make Windows sign in to a server the reply chose.
  if (/^[\\/]{2}/.test(path) || !/\w/.test(path)) return null;
  if (!/[\\/]/.test(path) && !HAS_EXTENSION.test(path) && !DOTFILE.test(path)) return null;
  const line = number(match[2] ?? match[4]);
  const endLine = number(match[3] ?? match[5]);
  return { path, line: line || null, endLine: line && endLine && endLine > line ? endLine : null };
}

/** In prose a path needs an extension or an ending slash, so "and/or" isn't looked up. */
function parseWord(word: string): FileRef | null {
  const ref = parseFileRef(word);
  if (!ref || word.includes("@")) return null;
  return HAS_EXTENSION.test(ref.path) || DOTFILE.test(ref.path) || /[\\/]$/.test(ref.path) ? ref : null;
}

const SCHEME = /^[a-z][a-z\d+.-]+:/i;

function parseHref(href: string): FileRef | null {
  if (!href || href.startsWith("#") || SCHEME.test(href)) return null;
  try {
    return parseFileRef(decodeURIComponent(href));
  } catch {
    return null;
  }
}

const escape = (text: string) =>
  text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const opening = (ref: FileRef) =>
  `<span class="file-ref" data-path="${escape(ref.path)}"` +
  `${ref.line ? ` data-line="${ref.line}"` : ""}${ref.endLine ? ` data-end="${ref.endLine}"` : ""}>`;

const WORD = /[^\s()[\]{}"'`<>,;]+/g;

/**
 * Marks what reads like a file path in text, code spans and links. They only become links once
 * the files are known to exist, so until then they show as plain text.
 */
export function fileRefs(md: MarkdownIt) {
  md.core.ruler.push("file_refs", (state) => {
    if (!(state.env as { files?: boolean }).files) return;
    const html = (content: string) => Object.assign(new state.Token("html_inline", "", 0), { content });
    const text = (content: string) => Object.assign(new state.Token("text", "", 0), { content });
    for (const block of state.tokens) {
      if (block.type !== "inline" || !block.children) continue;
      const out: Token[] = [];
      const children = block.children;
      for (let i = 0; i < children.length; i++) {
        const token = children[i];
        if (token.type === "link_open") {
          const end = children.findIndex((other, j) => j > i && other.type === "link_close");
          const inside = children.slice(i + 1, end);
          const guessed = token.markup === "linkify";
          const written = inside.map((child) => child.content).join("");
          const ref = guessed ? parseWord(written) : parseHref(String(token.attrGet("href") ?? ""));
          if (!ref) out.push(...children.slice(i, end + 1));
          // README.md also reads as a web address; it stays one unless the file exists.
          else if (guessed) out.push(html(opening(ref)), ...children.slice(i, end + 1), html("</span>"));
          else out.push(html(opening(ref)), ...inside, html("</span>"));
          i = end;
          continue;
        }
        if (token.type === "code_inline") {
          const ref = parseFileRef(token.content);
          if (ref) out.push(html(opening(ref)), token, html("</span>"));
          else out.push(token);
          continue;
        }
        if (token.type !== "text") {
          out.push(token);
          continue;
        }
        let last = 0;
        for (const match of token.content.matchAll(WORD)) {
          const word = match[0].replace(/[.:!?*]+$/, "");
          const ref = parseWord(word);
          if (!ref) continue;
          if (match.index > last) out.push(text(token.content.slice(last, match.index)));
          out.push(html(opening(ref)), text(word), html("</span>"));
          last = match.index + word.length;
        }
        if (last < token.content.length) out.push(text(token.content.slice(last)));
      }
      block.children = out;
    }
  });
}

export function placeText(ref: Pick<FileRef, "line" | "endLine">): string {
  if (!ref.line) return "";
  return ref.endLine ? `:${ref.line}-${ref.endLine}` : `:${ref.line}`;
}

const spokenPlace = (ref: Pick<FileRef, "line" | "endLine">) =>
  !ref.line ? "" : ref.endLine ? `, lines ${ref.line} to ${ref.endLine}` : `, line ${ref.line}`;

export const spokenRef = (name: string, ref: Pick<FileRef, "line" | "endLine">) => name + spokenPlace(ref);

/** Of several files with one name, the one this session read or edited, if that settles it. */
export function likelyTarget<T extends { path: string }>(targets: T[], touched: readonly string[]): T | null {
  if (targets.length === 1) return targets[0];
  const plain = (path: string) => path.replaceAll("/", "\\").toLowerCase();
  const known = new Set(touched.map(plain));
  const used = targets.filter((target) => known.has(plain(target.path)));
  return used.length === 1 ? used[0] : null;
}
