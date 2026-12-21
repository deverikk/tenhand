import { describe, expect, it } from "vitest";
import { conflictsOf, linesOf, locate, parseMerged, proposalsFrom, resultOf, take } from "./mergeEditor";

const m = (char: string, label = "") => char.repeat(23) + (label ? ` ${label}` : "") + "\n";
const merged =
  "a\nb\n" +
  m("<", "ours") +
  "mine 1\n" +
  m("|", "base") +
  "base 1\n" +
  m("=") +
  "main 1\n" +
  m(">", "theirs") +
  "c\n" +
  m("<", "ours") +
  "mine 2\n" +
  m("|", "base") +
  m("=") +
  "main 2\n" +
  m(">", "theirs");

describe("the 3-way merge editor", () => {
  it("reads git's diff3 merge into agreed parts and conflicts", () => {
    const segments = parseMerged(merged);
    expect(segments).toEqual([
      { kind: "same", text: "a\nb\n" },
      { kind: "conflict", ours: "mine 1\n", base: "base 1\n", theirs: "main 1\n" },
      { kind: "same", text: "c\n" },
      { kind: "conflict", ours: "mine 2\n", base: "", theirs: "main 2\n" },
    ]);
    expect(linesOf("x\ny")).toEqual(["x\n", "y"]);
    expect(parseMerged("<<<<<<< HEAD\nkept as text\n")).toEqual([
      { kind: "same", text: "<<<<<<< HEAD\nkept as text\n" },
    ]);
  });

  it("builds the result once every conflict is chosen", () => {
    const segments = parseMerged(merged);
    const [first, second] = conflictsOf(segments);
    expect(take(first, "both")).toBe("mine 1\nmain 1\n");
    expect(take({ ours: "no end", base: "", theirs: "x\n" } as never, "both")).toBe("no end\nx\n");
    expect(resultOf(segments, [{ how: "yours", text: take(first, "yours") }, null])).toBeNull();
    expect(
      resultOf(segments, [
        { how: "yours", text: take(first, "yours") },
        { how: "edited", text: "mine and main 2\n" },
      ]),
    ).toBe("a\nb\nmine 1\nc\nmine and main 2\n");
    expect(second.base).toBe("");
  });

  it("finds Claude's resolution of each conflict in the worktree file", () => {
    const segments = parseMerged(merged);
    const worktree = "a\nb\nmine 1, then main 1\nc\n<<<<<<< HEAD\nmine 2\n=======\nmain 2\n>>>>>>> origin/main\n";
    expect(proposalsFrom(segments, worktree)).toEqual(["mine 1, then main 1\n", null]);
    expect(proposalsFrom(segments, worktree.replace(/\n/g, "\r\n"))).toEqual(["mine 1, then main 1\n", null]);
    expect(proposalsFrom(segments, "a\nb\nx\nc\ny\n")).toEqual(["x\n", "y\n"]);
    expect(proposalsFrom(segments, "changed a\nb\nx\nc\ny\n")).toEqual([null, null]);
    expect(proposalsFrom(segments, null)).toEqual([null, null]);
  });

  it("finds where each conflict sits in one side's file", () => {
    expect(locate("a\nb\nmine 1\nc\nmine 2\n", ["mine 1\n", "mine 2\n"])).toEqual([3, 5]);
    expect(locate("a\nb\nc\n", ["", "zzz\n"])).toEqual([1, 1]);
  });
});
