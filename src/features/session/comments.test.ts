import { describe, expect, it } from "vitest";
import { clampLine, countByFile, lineLabel, newLineFor, pairedLine, threadsFor, type ReviewComment } from "./comments";

const comment = (id: number, file: string, line: number): ReviewComment => ({
  id,
  sessionId: "s",
  file,
  side: "new",
  line,
  endLine: line,
  snippet: "",
  body: `note ${id}`,
  status: "pending",
  createdAt: id,
});

describe("comments", () => {
  it("names the line or lines a comment is on", () => {
    expect(lineLabel(9, 9)).toBe("on line 9");
    expect(lineLabel(4, 9)).toBe("on lines 4–9");
  });

  it("counts comments per file", () => {
    const counts = countByFile([comment(1, "a.ts", 1), comment(2, "a.ts", 5), comment(3, "b.ts", 2)]);
    expect([...counts]).toEqual([
      ["a.ts", 2],
      ["b.ts", 1],
    ]);
  });

  it("collects a file's comments and the comment being written", () => {
    const comments = [comment(1, "a.ts", 1), comment(2, "b.ts", 5)];
    const draft = { file: "a.ts", side: "old" as const, line: 3, endLine: 4, snippet: "x" };
    expect(threadsFor(comments, "a.ts", draft).map((t) => t.kind)).toEqual(["comment", "draft"]);
    expect(threadsFor(comments, "b.ts", draft).map((t) => t.kind)).toEqual(["comment"]);
  });

  it("keeps a line inside the file", () => {
    expect(clampLine(40, 12)).toBe(12);
    expect(clampLine(0, 12)).toBe(1);
    expect(clampLine(3, 0)).toBe(1);
  });

  it("finds where an old line lands in the new file", () => {
    const chunks = [
      { fromA: 3, toA: 2, fromB: 3, toB: 4 },
      { fromA: 5, toA: 6, fromB: 7, toB: 11 },
    ];
    expect(newLineFor(1, chunks)).toBe(1);
    expect(newLineFor(3, chunks)).toBe(5);
    expect(newLineFor(5, chunks)).toBe(11);
    expect(newLineFor(7, chunks)).toBe(12);
  });

  it("pairs an unchanged line with the same line on the other side", () => {
    const chunks = [{ fromA: 5, toA: 5, fromB: 5, toB: 6 }];
    expect(pairedLine(3, "new", chunks)).toBe(3);
    expect(pairedLine(9, "new", chunks)).toBe(8);
    expect(pairedLine(8, "old", chunks)).toBe(9);
    expect(pairedLine(6, "new", chunks)).toBeNull();
    expect(pairedLine(5, "old", chunks)).toBeNull();
  });
});
