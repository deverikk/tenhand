import { describe, expect, it } from "vitest";
import { compareTexts, linesChanged, versionBefore, versionTitle, type Version } from "./versions";

const version = (fields: Partial<Version>): Version => ({
  id: 1,
  number: 1,
  message: null,
  restored: null,
  added: null,
  removed: null,
  createdAt: 0,
  ...fields,
});

describe("versions", () => {
  it("are called after what led to them", () => {
    expect(versionTitle(version({ message: "Add a total" }))).toBe("Add a total");
    expect(versionTitle(version({}))).toBe("First version");
    expect(versionTitle(version({ number: 4 }))).toBe("Changed outside the chat");
    expect(versionTitle(version({ number: 4, restored: 2 }))).toBe("Brought back v2");
  });

  it("count a rewritten line once, and nothing for pictures", () => {
    expect(linesChanged(version({ added: 3, removed: 9 }))).toBe("9 lines changed");
    expect(linesChanged(version({ added: 1, removed: 1 }))).toBe("1 line changed");
    expect(linesChanged(version({}))).toBeNull();
  });

  it("know the one before", () => {
    const all = [version({ id: 9, number: 3 }), version({ id: 4, number: 1 })];
    expect(versionBefore(all, 9)?.id).toBe(4);
    expect(versionBefore(all, 4)).toBeUndefined();
  });
});

describe("compareTexts", () => {
  it("finds the new texts and where each change is", () => {
    const before = ["Bundle size", "Editor", "310 KB", "Total", "452 KB"];
    const after = ["Bundle size", "Editor", "188 KB", "Diff view", "96 KB", "Total", "426 KB"];
    expect(compareTexts(before, after)).toEqual({
      added: [2, 3, 4, 6],
      stops: [
        { before: 2, after: 2 },
        { before: 4, after: 6 },
      ],
    });
  });

  it("points at a text that is only gone", () => {
    expect(compareTexts(["a", "b"], ["a"])).toEqual({ added: [], stops: [{ before: 1, after: 0 }] });
    expect(compareTexts([], [])).toEqual({ added: [], stops: [] });
  });
});
