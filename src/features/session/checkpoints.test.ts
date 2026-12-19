import { describe, expect, it } from "vitest";
import { filesChanged, markerText, placeCheckpoints, type Checkpoint } from "./checkpoints";

const point = (prompt: string, files = 0, at = 0): Checkpoint => ({ id: prompt, prompt, files, at });
const turn = (id: string, prompt: string) => ({ id, prompt });

describe("checkpoints", () => {
  it("puts each checkpoint above the turn it was taken for", () => {
    const placed = placeCheckpoints(
      [turn("t1", "Search by title"), turn("t2", "Cap at 20"), turn("t3", "Add a test")],
      [point("Search by title"), point("Cap at 20", 2), point("Add a test", 1)],
    );
    expect([...placed].map(([id, p]) => [id, p.number])).toEqual([
      ["t3", 3],
      ["t2", 2],
      ["t1", 1],
    ]);
  });

  it("leaves older turns without a checkpoint and matches repeated words from the end", () => {
    const placed = placeCheckpoints(
      [turn("old", "continue"), turn("t1", "Fix it"), turn("t2", "continue")],
      [point("Fix it"), point("continue", 1)],
    );
    expect(placed.has("old")).toBe(false);
    expect(placed.get("t2")?.number).toBe(2);
    expect(placed.get("t1")?.number).toBe(1);
  });

  it("skips a checkpoint whose turn isn't in the list", () => {
    const placed = placeCheckpoints([turn("t1", "Two")], [point("One"), point("Two")]);
    expect(placed.get("t1")?.number).toBe(2);
    expect(placed.size).toBe(1);
  });

  it("labels a checkpoint with the files changed before it", () => {
    const at = new Date(2026, 11, 19, 14, 14).getTime();
    expect(markerText({ number: 1, checkpoint: point("a", 0, at) }, at)).toMatch(/^Checkpoint 1 · 2:14/);
    expect(markerText({ number: 3, checkpoint: point("a", 4, at) }, at)).toMatch(/^Checkpoint 3 · 4 files · 2:14/);
    expect(filesChanged(0)).toBe("no changes");
    expect(filesChanged(1)).toBe("1 file");
  });
});
