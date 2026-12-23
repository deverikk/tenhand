import { describe, expect, it } from "vitest";
import { outputChange } from "./outputChange";

const apply = (before: string, next: string) => {
  const { dropped, kept, insert } = outputChange(before, next);
  return before.slice(dropped, kept) + insert;
};
const lines = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => `line ${from + i}`).join("\n");

describe("outputChange", () => {
  it("adds what is new", () => {
    expect(outputChange("a\nb", "a\nb\nc\nd")).toEqual({ dropped: 0, kept: 3, insert: "\nc\nd", added: 2 });
  });

  it("redraws only the last line of a progress bar", () => {
    expect(outputChange("start\n10%", "start\n20%")).toEqual({ dropped: 0, kept: 6, insert: "20%", added: 0 });
  });

  it("drops the oldest lines and keeps the rest in place", () => {
    const change = outputChange(lines(0, 500), lines(20, 510));
    expect(change.dropped).toBe(lines(0, 20).length + 1);
    expect(change.added).toBe(10);
    expect(apply(lines(0, 500), lines(20, 510))).toBe(lines(20, 510));
  });

  it("starts over when nothing is the same", () => {
    expect(apply("abc", "xyz\n1")).toBe("xyz\n1");
    expect(apply("abc", "")).toBe("");
    expect(apply("", "abc")).toBe("abc");
  });
});
