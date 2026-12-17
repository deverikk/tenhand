import { describe, expect, it } from "vitest";
import {
  clampLine,
  commentsMessage,
  countByFile,
  lineLabel,
  newLineFor,
  pairedLine,
  parseReplies,
  threadsFor,
  type ReviewComment,
} from "./comments";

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
  reply: null,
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

  it("puts every comment in one message the agent can answer line by line", () => {
    const range = { ...comment(12, "src/search.ts", 9), endLine: 10, snippet: "return db.byTitle(q, 50);\n" };
    const removed = { ...comment(14, "src/old.ts", 3), side: "old" as const, snippet: "" };
    const message = commentsMessage([range, removed]);
    expect(message).toContain("left 2 comments");
    expect(message).toContain("1. [#12] src/search.ts, lines 9–10\n```\nreturn db.byTitle(q, 50);\n```\nnote 12");
    expect(message).toContain("2. [#14] src/old.ts, line 3 of the old version (removed or changed)\nnote 14");
    expect(message.endsWith("[#12] Capped the results at 20 and added a test.")).toBe(true);
  });

  it("fences code that has backticks in it", () => {
    const message = commentsMessage([{ ...comment(1, "a.md", 1), snippet: "```js" }]);
    expect(message).toContain("````\n```js\n````");
  });

  it("reads the agent's reply lines", () => {
    const text =
      "Done.\n\n[#12] Capped at 20.\n- [#14]   Removed it.  \nnot [#15] this\n[#12] Capped at 20 and tested.";
    expect(parseReplies(text)).toEqual([
      { id: 12, text: "Capped at 20 and tested." },
      { id: 14, text: "Removed it." },
    ]);
  });
});
