import MarkdownIt from "markdown-it";
import { describe, expect, it } from "vitest";
import { FOLD_AFTER, isNumber, readTable, tables, toCsv } from "./tables";

const md = new MarkdownIt({ html: false, linkify: true }).use(tables);
const metaOf = (markdown: string) =>
  md.parse(markdown, {}).find(({ type }) => type === "table_open")!.meta as { source: string };

describe("tables in replies", () => {
  it("lines up columns of numbers only", () => {
    const html = md.render("| Client | Net | Phone |\n|---|---|:--|\n| Acme 2 | $1,200.50 | 55 |\n| Bolt | — | 66 |");
    expect(html).toContain('<td class="number">$1,200.50</td>');
    expect(html).toContain('<th class="number">Net</th>');
    expect(html).toContain("<td>Acme 2</td>");
    expect(html).toContain('<td style="text-align:left">55</td>');
  });

  it("knows a number", () => {
    for (const text of ["1", "-3.5", "12%", "1 200,00 €", "$5", "40 ms", "1e5"])
      expect(isNumber(text), text).toBe(true);
    for (const text of ["", "v1", "2 files", "2026-12-24", "1.2.3-beta"]) expect(isNumber(text), text).toBe(false);
  });

  it("keeps the source, also from a list or a quote", () => {
    const table = "| a \\| b | c |\n| --- | ---: |\n| **1** | 2 |";
    expect(metaOf(table).source).toBe(table);
    expect(metaOf(`- one\n\n${table.replace(/^/gm, "  ")}`).source).toBe(table);
    expect(metaOf(table.replace(/^/gm, "> ")).source).toBe(table);
  });

  it("folds the rows after the first ones", () => {
    const rows = (count: number) => `| a |\n|---|\n${"| x |\n".repeat(count)}`;
    expect(md.render(rows(FOLD_AFTER))).not.toContain("table-rest");
    expect(md.render(rows(FOLD_AFTER + 2)).split('class="table-rest"')).toHaveLength(3);
  });

  it("writes CSV", () => {
    const source = '|  | Note |\n|---|---|\n| [Acme, Inc](https://a.b) | says "hi" |\n| `x` |  |\n| - | |';
    expect(readTable(source)).toEqual([
      ["", "Note"],
      ["Acme, Inc", 'says "hi"'],
      ["x", ""],
      ["-", ""],
    ]);
    expect(toCsv(source)).toBe(',Note\r\n"Acme, Inc","says ""hi"""\r\nx,\r\n-,\r\n');
  });
});
