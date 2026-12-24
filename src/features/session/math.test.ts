import MarkdownIt from "markdown-it";
import { describe, expect, it } from "vitest";
import { formulaOf, math } from "./math";
import { plainText } from "./replyCopy";

const md = new MarkdownIt({ html: false, linkify: true }).use(math);
const formulas = (markdown: string) =>
  md
    .parse(markdown, {})
    .flatMap((token) => [token, ...(token.children ?? [])])
    .filter(({ type }) => type.startsWith("math_"))
    .map((token) => [token.type === "math_block" ? "block" : "inline", formulaOf(token).tex]);

describe("formulas in replies", () => {
  it("finds them inside a line", () => {
    expect(formulas("So $x^2 + 1$, or \\(a_1 b_1\\).")).toEqual([
      ["inline", "x^2 + 1"],
      ["inline", "a_1 b_1"],
    ]);
    expect(formulas("| a |\n|---|\n| $x$ |")).toEqual([["inline", "x"]]);
  });

  it("finds them on their own", () => {
    expect(formulas("Then:\n$$\n\\frac{a}{b}\n$$\nDone")).toEqual([["block", "\\frac{a}{b}"]]);
    expect(formulas("\\[ x = 1 \\]")).toEqual([["block", "x = 1"]]);
    expect(formulas("> $$x$$")).toEqual([["block", "x"]]);
    expect(formulas("- one\n\n  $$\n  a\n  $$")).toEqual([["block", "a"]]);
  });

  it("leaves prices, variables and code alone", () => {
    for (const text of [
      "It costs $5 and $10.",
      "From $5-$10, or $3/$4.",
      "$HOME and $PATH",
      "$HOME:$PATH",
      "US$5 or US$6",
      "`$x$`",
      "```\n$$x$$\n```",
      "\\$x\\$",
      "$ x $",
      "$$\nnever closed",
    ])
      expect(formulas(text), text).toEqual([]);
  });

  it("copies them as they were written", () => {
    expect(plainText("So \\(a_1 b_1\\) and $x_1 y_1$.\n\n$$\na\n$$")).toBe(
      "So \\(a_1 b_1\\) and $x_1 y_1$.\n\n$$\na\n$$",
    );
  });

  it("never lets HTML through", () => {
    expect(md.render("$<img src=x>$\n\n$$<b>$$")).not.toMatch(/<(img|b)>?/);
  });
});
