import { describe, expect, it } from "vitest";
import { nextMatch } from "./typeAhead";

const items = ["Open in split", "Pin", "Rename", "Pin to top", "Delete…"];

describe("nextMatch", () => {
  it("jumps to the first item that starts with the typed text", () => {
    expect(nextMatch(items, "r", -1)).toBe(2);
    expect(nextMatch(items, "pin t", 1)).toBe(3);
  });

  it("cycles through items with the same first letter when the letter repeats", () => {
    expect(nextMatch(items, "p", 1)).toBe(3);
    expect(nextMatch(items, "pp", 3)).toBe(1);
  });

  it("finds nothing when no item matches", () => {
    expect(nextMatch(items, "x", 0)).toBe(-1);
  });
});
