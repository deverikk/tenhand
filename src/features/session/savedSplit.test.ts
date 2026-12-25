import { describe, expect, it } from "vitest";
import { isTooNarrow, parseSplit, shareAt } from "./savedSplit";

describe("split view", () => {
  it("needs room for two message boxes", () => {
    expect(isTooNarrow(724)).toBe(true);
    expect(isTooNarrow(725)).toBe(false);
  });

  it("keeps the line where both sides have room", () => {
    expect(shareAt(600, 100, 1000)).toBe(0.5);
    expect(shareAt(100, 100, 1000)).toBe(0.36);
    expect(shareAt(1100, 100, 1000)).toBe(0.64);
    expect(shareAt(100, 100, 400)).toBe(0.5);
  });

  it("only brings back two different sessions", () => {
    expect(parseSplit('{"ids":["a","b"],"active":0}')).toEqual({ ids: ["a", "b"], active: 0 });
    for (const raw of [null, "{", "[]", '{"ids":["a"]}', '{"ids":["a","a"]}', '{"ids":["a",1]}']) {
      expect(parseSplit(raw)).toBeNull();
    }
  });
});
