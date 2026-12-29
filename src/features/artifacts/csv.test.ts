import { describe, expect, it } from "vitest";
import { findCharset, findSeparator, looksLikeFormula, parseNumber, Sheet } from "./csv";

const rows = (sheet: Sheet) => sheet.slice(0, sheet.shown);

describe("reading", () => {
  it("handles quotes, line breaks and separators inside cells", () => {
    const sheet = new Sheet('name,note\r\n"Smith, J","said ""hi""\nand left"\r\n"",x\r\n');
    expect(sheet.info.columns).toEqual(["name", "note"]);
    expect(rows(sheet)).toEqual([
      ["Smith, J", 'said "hi"\nand left'],
      ["", "x"],
    ]);
    expect(sheet.info.misfit).toBeNull();
  });

  it("reads every line ending, a missing last one, and empty last cells", () => {
    for (const end of ["\n", "\r\n", "\r"]) {
      expect(rows(new Sheet(`a,b${end}1,${end}${end}3,4`))).toEqual([
        ["1", ""],
        ["3", "4"],
      ]);
    }
  });

  it("finds the separator, not one inside quotes", () => {
    expect(findSeparator('a;b\n"1,2,3";4\n"5,6,7";8')).toBe(";");
    expect(findSeparator("a\tb\n1,5\t2,5")).toBe("\t");
    expect(findSeparator("only\none\ncolumn")).toBe(",");
  });

  it("names the first row that doesn't fit, and still shows all its cells", () => {
    const sheet = new Sheet("a,b\n1,2\n1,2,3\n1\n");
    expect(sheet.info.misfit).toEqual({ row: 2, cells: 3, count: 2 });
    expect(sheet.info.columns).toEqual(["a", "b", "Column 3"]);
    expect(rows(sheet)[1]).toEqual(["1", "2", "3"]);
    expect(rows(sheet)[2]).toEqual(["1", "", ""]);
  });

  it("says where a quote is never closed", () => {
    expect(new Sheet('a,b\n1,2\n"3,4\n5,6').info.unclosed).toBe(2);
  });

  it("keeps a first row of only numbers as a row", () => {
    const sheet = new Sheet("1,2\n3,4");
    expect(sheet.info).toMatchObject({ columns: ["Column 1", "Column 2"], rows: 2 });
  });

  it("is fine with an empty file", () => {
    expect(new Sheet("").info).toMatchObject({ columns: [], rows: 0 });
  });
});

describe("numbers", () => {
  it("reads them with either decimal sign", () => {
    expect(parseNumber("1,284.50", ".")).toEqual({ value: 1284.5, decimals: 2, unit: "" });
    expect(parseNumber("1.284,50 €", ",")).toEqual({ value: 1284.5, decimals: 2, unit: "€" });
    expect(parseNumber("-$5", ".")?.value).toBe(-5);
    expect(parseNumber("12%", ".")?.unit).toBe("%");
    for (const text of ["", "2026-12-24", "1.2.3", "12,34.5", "v2", "1 of 3"])
      expect(parseNumber(text, ".")).toBeNull();
  });

  it("adds up a column exactly, by the sign the column uses", () => {
    expect(new Sheet("n\n0.1\n0.2\n").sum(0)).toEqual({
      text: (0.3).toLocaleString(undefined, { minimumFractionDigits: 1 }),
      count: 2,
    });
    const comma = new Sheet('a;n\nx;"1.000,5"\ny;2,25\nz;\n');
    expect(comma.sum(1)).toEqual({ text: (1002.75).toLocaleString(undefined, { minimumFractionDigits: 2 }), count: 2 });
  });

  it("adds up neither text, percentages nor two currencies", () => {
    expect(new Sheet("n\n1\ntwo\n").sum(0)).toBeNull();
    expect(new Sheet("n\n1%\n2%\n").sum(0)).toBeNull();
    expect(new Sheet("n\n$1\n€2\n").sum(0)).toBeNull();
  });
});

describe("sorting and filtering", () => {
  const sheet = () => new Sheet("name,size\nb,10\na,9\nC,\nd,100\n");

  it("sorts numbers as numbers and leaves empty cells at the end", () => {
    const one = sheet();
    one.arrange("", { column: 1, down: true });
    expect(rows(one).map(([name]) => name)).toEqual(["d", "b", "a", "C"]);
    one.arrange("", { column: 1, down: false });
    expect(rows(one).map(([name]) => name)).toEqual(["a", "b", "d", "C"]);
    one.arrange("", { column: 0, down: false });
    expect(rows(one).map(([name]) => name)).toEqual(["a", "b", "C", "d"]);
    one.arrange("", null);
    expect(rows(one)[0][0]).toBe("b");
  });

  it("filters by a cell's text and adds up what is left", () => {
    const one = sheet();
    one.arrange("10", { column: 1, down: true });
    expect(rows(one).map(([name]) => name)).toEqual(["d", "b"]);
    expect(one.sum(1)).toEqual({ text: "110", count: 2 });
    one.arrange("b,10", null);
    expect(one.shown).toBe(0);
  });
});

describe("copying", () => {
  it("keeps the columns, and stops cells from running in Excel", () => {
    const sheet = new Sheet('a,b\n=1+1,-5\n"x\ty","@SUM(A1)"\n+49 30,ok\n');
    expect(sheet.copy(0, 3, [0, 1], true)).toEqual({
      text: "a\tb\r\n'=1+1\t-5\r\n\"x\ty\"\t'@SUM(A1)\r\n+49 30\tok",
      guarded: 2,
    });
    expect(sheet.copy(0, 1, [1, 1], false).text).toBe("-5");
    expect(sheet.formulas()).toBe(2);
  });

  it("knows a formula from a number", () => {
    for (const cell of ["=A1", "+cmd|x", "-2+3", "@x", "\t=1"]) expect(looksLikeFormula(cell)).toBe(true);
    for (const cell of ["-5", "+1.5", "-", "a=b", ""]) expect(looksLikeFormula(cell)).toBe(false);
  });
});

describe("findCharset", () => {
  it("tells UTF-8 from older ones", () => {
    expect(findCharset(new TextEncoder().encode("žąsis"))).toBe("utf-8");
    expect(findCharset(new Uint8Array([0x63, 0x61, 0x66, 0xe9]))).toBe("windows-1252");
    expect(findCharset(new Uint8Array([0xff, 0xfe, 0x61, 0]))).toBe("utf-16le");
  });
});
