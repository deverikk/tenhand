import { describe, expect, it } from "vitest";
import { plainText, terminalLines, terminalSpans } from "./terminalText";

const ESC = "\u001b";

describe("terminalSpans", () => {
  it("keeps the colours a program asked for", () => {
    expect(terminalSpans(`${ESC}[1;32m✓${ESC}[0m done ${ESC}[91mbad${ESC}[39m.`)).toEqual([
      { text: "✓", style: "ansi-green ansi-bold" },
      { text: " done ", style: "" },
      { text: "bad", style: "ansi-red" },
      { text: ".", style: "" },
    ]);
  });

  it("reads the short reset, and skips past 256 and full colours", () => {
    expect(terminalSpans(`${ESC}[31ma${ESC}[mb${ESC}[38;5;2mc${ESC}[38;2;1;31;1md${ESC}[48;5;1me`)).toEqual([
      { text: "a", style: "ansi-red" },
      { text: "b", style: "" },
      { text: "c", style: "ansi-green" },
      { text: "de", style: "" },
    ]);
  });

  it("drops what moves the cursor or sets a title", () => {
    expect(plainText(`${ESC}]0;title\u0007${ESC}[2K${ESC}[1Ghello${ESC}[?25l${ESC}(B`)).toBe("hello");
  });
});

describe("terminalLines", () => {
  it("shows a line redrawn in place once", () => {
    expect(terminalLines("10%\r50%\r100%\r\ndone\n\n")).toEqual(["100%", "done"]);
  });

  it("has no lines for no output", () => {
    expect(terminalLines(" \n")).toEqual([]);
  });

  it("copes with very long output", () => {
    const output = `${ESC}[32mok${ESC}[0m a line of output\r\n`.repeat(100_000);
    expect(terminalSpans(terminalLines(output).slice(-2000).join("\n"))).toHaveLength(4000);
  });
});
