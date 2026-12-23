import { describe, expect, it } from "vitest";
import { discardedText, isUncommitted, meets, newLines } from "./discard";
import type { PendingFile } from "./commitFiles";
import type { ChangedFile } from "./review";

const file = (over: Partial<ChangedFile>): ChangedFile => ({
  path: "src/a.ts",
  oldPath: null,
  status: "M",
  added: 24,
  removed: 1,
  similarity: null,
  ...over,
});

describe("meets", () => {
  it("compares changed lines", () => {
    expect(meets({ from: 2, to: 4 }, { from: 4, to: 6 })).toBe(true);
    expect(meets({ from: 2, to: 3 }, { from: 4, to: 6 })).toBe(false);
  });

  it("finds removed lines by where they were", () => {
    const removed = newLines({ fromA: 5, toA: 6, fromB: 5, toB: 4 });
    expect(removed).toEqual({ from: 5, to: 4 });
    expect(meets(removed, { from: 5, to: 4 })).toBe(true);
    expect(meets(removed, { from: 8, to: 7 })).toBe(false);
  });
});

it("knows a renamed file by either name", () => {
  const pending = [{ path: "src/b.ts", oldPath: "src/a.ts" }] as PendingFile[];
  expect(isUncommitted(file({}), pending)).toBe(true);
  expect(isUncommitted(file({ path: "src/c.ts" }), pending)).toBe(false);
});

it("says what was discarded", () => {
  expect(discardedText(file({}))).toBe("Discarded a.ts, 24 added lines and 1 removed line.");
  expect(discardedText(file({ path: "logo.png", added: null, removed: null }))).toBe("Discarded logo.png.");
});
