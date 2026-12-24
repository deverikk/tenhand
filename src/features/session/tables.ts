import MarkdownIt, { type MarkdownIt as Markdown, type Token } from "markdown-it";
import { inlineText } from "./replyCopy";

/** Rows shown before a long table folds. */
export const FOLD_AFTER = 30;

const NUMBER = /^[-−+]?[$€£¥]?\s?[-−+]?\d[\d\s.,']*(?:e[-+]?\d+)?\s?(?:%|[$€£¥]|[a-zµ]{1,3})?$/i;
const EMPTY = /^[-–—]?$/;

export const isNumber = (text: string) => NUMBER.test(text.trim());

interface Cell {
  open: Token;
  content: string;
  text: string;
}

const alignment = (open: Token) => /text-align:\s*(\w+)/.exec(String(open.attrGet("style") ?? ""))?.[1];
const RULE: Record<string, string> = { left: ":---", center: ":---:", right: "---:" };

/** A table on its own, whatever list or quote it was in. */
function sourceOf([head, ...body]: Cell[][]): string {
  const line = (cells: string[]) => `| ${cells.join(" | ")} |`;
  const row = (cells: Cell[]) => line(cells.map(({ content }) => content.replaceAll("|", "\\|")));
  return [row(head), line(head.map(({ open }) => RULE[alignment(open) ?? ""] ?? "---")), ...body.map(row)].join("\n");
}

function rowsFrom(tokens: Token[], start: number) {
  const rows: { open: Token; cells: Cell[] }[] = [];
  for (let i = start + 1; tokens[i] && tokens[i].type !== "table_close"; i++) {
    const { type } = tokens[i];
    if (type === "tr_open") rows.push({ open: tokens[i], cells: [] });
    else if (type === "th_open" || type === "td_open")
      rows.at(-1)!.cells.push({ open: tokens[i], content: tokens[i + 1].content, text: inlineText(tokens[i + 1]) });
  }
  return rows;
}

/** Goes before plugins that change what cells say. Lines up columns of numbers, folds long tables, and keeps each table's source for copying. */
export function tables(md: Markdown) {
  md.core.ruler.push("tables", (state) => {
    state.tokens.forEach((token, start) => {
      if (token.type !== "table_open") return;
      const rows = rowsFrom(state.tokens, start);
      const [head, ...body] = rows;
      token.meta = { source: sourceOf(rows.map(({ cells }) => cells)), rows: body.length };
      head.cells.forEach(({ open }, column) => {
        const values = body.map(({ cells }) => cells[column]?.text.trim() ?? "");
        const numbers = values.some(isNumber) && values.every((value) => isNumber(value) || EMPTY.test(value));
        if (!numbers || alignment(open)) return;
        for (const { cells } of rows) cells[column]?.open.attrJoin("class", "number");
      });
      if (body.length > FOLD_AFTER) for (const { open } of body.slice(FOLD_AFTER)) open.attrJoin("class", "table-rest");
    });
  });
}

const plain = new MarkdownIt({ html: false });

/** What a table's cells say, without Markdown's marks. */
export const readTable = (source: string) =>
  rowsFrom(plain.parse(source, {}), 0).map(({ cells }) => cells.map(({ text }) => text));

const quoted = (cell: string) => (/[",\r\n]|^\s|\s$/.test(cell) ? `"${cell.replaceAll('"', '""')}"` : cell);

export const toCsv = (source: string) =>
  readTable(source)
    .map((row) => `${row.map(quoted).join(",")}\r\n`)
    .join("");
