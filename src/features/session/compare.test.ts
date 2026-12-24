import { describe, expect, it } from "vitest";
import { canDiscardIn, endsNow, NOW, pickedPair, scopeText, togglePick, turnFiles, turnStart } from "./compare";

const point = (id: string, prompt = id) => ({ id, prompt, at: 0, files: 0 });

describe("the last turn", () => {
  it("starts at the last message, not where files were put back or discarded", () => {
    const list = [
      point("a", "Add tax"),
      point("b", "Before we start, read the docs"),
      point("c", "Before discarding tax.ts"),
      point("d", "Before rewinding to checkpoint 2"),
    ];
    expect(turnStart(list)?.id).toBe("b");
    expect(turnStart([])).toBeUndefined();
  });

  it("knows its number of files only when nothing came after", () => {
    expect(turnFiles({ checkpoints: [point("a")], nowFiles: 3 })).toBe(3);
    expect(turnFiles({ checkpoints: [point("a"), point("b", "Before discarding 2 files")], nowFiles: 1 })).toBeNull();
  });
});

describe("picking two checkpoints", () => {
  const list = [point("a"), point("b"), point("c")];

  it("keeps two at most", () => {
    expect(togglePick([], "a")).toEqual(["a"]);
    expect(togglePick(["a", "b"], "b")).toEqual(["a"]);
    expect(togglePick(["a", "b"], "c")).toEqual(["a", "c"]);
  });

  it("sorts them, with now as the newest", () => {
    expect(pickedPair(list, ["c", "a"])).toEqual({ from: list[0], to: list[2] });
    expect(pickedPair(list, [NOW, "b"])).toEqual({ from: list[1], to: undefined });
    expect(pickedPair(list, ["b"])).toBeNull();
  });
});

describe("a part of the work", () => {
  it("only lets changes that are on disk be commented on or discarded", () => {
    const past = { kind: "checkpoints", from: point("a"), to: point("b") } as const;
    expect(endsNow(past)).toBe(false);
    expect(endsNow({ kind: "checkpoints", from: point("a") })).toBe(true);
    expect(canDiscardIn({ kind: "turn" })).toBe(false);
    expect(canDiscardIn({ kind: "uncommitted" })).toBe(true);
    expect(scopeText({ kind: "checkpoints", from: point("a") })).toMatch(/ to now$/);
  });
});
