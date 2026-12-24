import type { MarkdownIt, Token } from "markdown-it";

export type Formula = {
  tex: string;
  /** With its marks, as the reply wrote it. */
  raw: string;
  /** On a line of its own. */
  display: boolean;
};

export const formulaOf = (token: Token) => token.meta as unknown as Formula;

const MARKS = [
  { open: "$$", close: "$$", display: true },
  { open: "\\[", close: "\\]", display: true },
  { open: "\\(", close: "\\)", display: false },
  { open: "$", close: "$", display: false },
];

const MOST = 5000;

function closingAt(src: string, from: number, close: string): number {
  for (let at = src.indexOf(close, from); at >= 0; at = src.indexOf(close, at + 1)) {
    let slashes = 0;
    while (src[at - 1 - slashes] === "\\") slashes++;
    if (slashes % 2 === 0) return at;
  }
  return -1;
}

/** A formula starting here. Prices and variables such as $5 or $HOME are left as text. */
export function formulaAt(src: string, at: number): Formula | null {
  const mark = MARKS.find(({ open }) => src.startsWith(open, at));
  if (!mark) return null;
  const start = at + mark.open.length;
  const end = closingAt(src, start, mark.close);
  if (end < 0 || end - start > MOST) return null;
  const tex = src.slice(start, end);
  if (!tex.trim() || /\n\s*\n/.test(tex)) return null;
  const single = mark.open === "$";
  if (single && (/^\s|\s$|`/.test(tex) || /\w/.test(src[at - 1] ?? "") || /\w/.test(src[end + 1] ?? ""))) return null;
  return { tex: tex.trim(), raw: src.slice(at, end + mark.close.length), display: mark.display };
}

/** Finds formulas in Markdown. Without a renderer of its own, each shows as it was written. */
export function math(md: MarkdownIt) {
  md.inline.ruler.before("escape", "math", (state, silent) => {
    const formula = formulaAt(state.src, state.pos);
    if (!formula) return false;
    if (!silent) state.push("math_inline", "", 0).meta = formula;
    state.pos += formula.raw.length;
    return true;
  });
  md.block.ruler.before(
    "fence",
    "math",
    (state, startLine, endLine, silent) => {
      if (state.sCount[startLine] - state.blkIndent >= 4) return false;
      const first = state.bMarks[startLine] + state.tShift[startLine];
      const open = ["$$", "\\["].find((mark) => state.src.startsWith(mark, first));
      if (!open) return false;
      const close = open === "$$" ? "$$" : "\\]";
      const lines: string[] = [];
      let line = startLine;
      for (let done = false; !done; line++) {
        if (line >= endLine || (line > startLine && state.isEmpty(line))) return false;
        const from = state.bMarks[line] + state.tShift[line] + (line === startLine ? open.length : 0);
        const text = state.src.slice(from, state.eMarks[line]);
        const end = closingAt(text, 0, close);
        // Words after the formula make it part of a paragraph.
        if (end >= 0 && text.slice(end + close.length).trim()) return false;
        done = end >= 0;
        lines.push(done ? text.slice(0, end) : text);
      }
      const tex = lines.join("\n");
      if (!tex.trim() || tex.length > MOST) return false;
      if (silent) return true;
      const token = state.push("math_block", "", 0);
      token.block = true;
      token.map = [startLine, line];
      token.meta = { tex: tex.trim(), raw: `${open}${tex}${close}`, display: true } satisfies Formula;
      state.line = line;
      return true;
    },
    { alt: ["paragraph", "reference", "blockquote", "list"] },
  );
  const written = (tokens: Token[], idx: number) => md.utils.escapeHtml(formulaOf(tokens[idx]).raw);
  md.renderer.rules.math_inline = written;
  md.renderer.rules.math_block = (tokens, idx) => `<p>${written(tokens, idx)}</p>\n`;
}
