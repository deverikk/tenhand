import { describe, expect, it } from "vitest";
import { newTurn } from "./messages";
import { plainText, replyHtml, replyOf } from "./replyCopy";

describe("copying a reply", () => {
  it("takes what Claude said, without steps", () => {
    const turn = newTurn("Fix it");
    turn.items.push(
      { kind: "text", text: "I'll look. " },
      { kind: "tool", id: "1", name: "Read", summary: "", status: "done" },
      { kind: "text", text: "\n**Fixed.**" },
    );
    expect(replyOf(turn)).toBe("I'll look.\n\n**Fixed.**");
  });

  it("leaves out Markdown's marks in plain text", () => {
    const markdown =
      "## Done\n\nPads **all** [numbers](https://a.b) in `a.ts`.\n\n- one\n- two\n  1. deep\n\n```ts\nconst a = 1;\n```\n\n| a | b |\n|---|---|\n| 1 | 2 |";
    expect(plainText(markdown)).toBe(
      "Done\n\nPads all numbers in a.ts.\n\n- one\n- two\n  1. deep\n\nconst a = 1;\n\na\tb\n1\t2",
    );
  });

  it("never lets HTML in a reply through", () => {
    expect(replyHtml("<img src=x>")).not.toContain("<img");
  });
});
