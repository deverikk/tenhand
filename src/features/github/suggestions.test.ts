import { describe, expect, it } from "vitest";
import { bodyParts, clash, fromWhom, type Pick } from "./suggestions";

const fence = "```";

describe("suggestions in a comment", () => {
  it("takes them out of the text", () => {
    const body = `Swap these:\r\n${fence}suggestion\r\n  a\r\n  b\r\n${fence}\r\nThanks`;
    expect(bodyParts(body)).toEqual([
      { kind: "text", text: "Swap these:" },
      { kind: "suggestion", index: 0, lines: ["  a", "  b"] },
      { kind: "text", text: "Thanks" },
    ]);
  });

  it("tells deleting lines from leaving an empty one", () => {
    expect(bodyParts(`${fence}suggestion\n${fence}`)).toEqual([{ kind: "suggestion", index: 0, lines: [] }]);
    expect(bodyParts(`${fence}suggestion\n\n${fence}`)).toEqual([{ kind: "suggestion", index: 0, lines: [""] }]);
  });

  it("keeps fences that are part of the suggestion or of other code", () => {
    expect(bodyParts(`${fence}\`suggestion\n${fence}js\nx\n${fence}\n${fence}\``)).toEqual([
      { kind: "suggestion", index: 0, lines: [`${fence}js`, "x", fence] },
    ]);
    const quoted = `~~~md\n${fence}suggestion\nx\n${fence}\n~~~`;
    expect(bodyParts(quoted)).toEqual([{ kind: "text", text: quoted }]);
  });
});

it("finds two for the same lines", () => {
  const pick = (key: string, line: number, endLine: number, by = "mira"): Pick => ({
    key,
    thread: key,
    file: "a.ts",
    line,
    endLine,
    was: null,
    lines: [],
    by,
    credit: null,
  });
  const first = pick("a", 3, 5);
  expect(clash(pick("b", 5, 6), [first])).toBe(first);
  expect(clash(pick("b", 6, 6), [first])).toBeUndefined();
  expect(clash(first, [first])).toBeUndefined();
  expect(fromWhom([first, pick("b", 9, 9, "jonas"), pick("c", 10, 10)])).toBe("From mira and jonas");
});
