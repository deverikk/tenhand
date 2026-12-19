import { describe, expect, it } from "vitest";
import { conversationCut, filesChanged, markerText, placeCheckpoints, type Checkpoint } from "./checkpoints";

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

describe("conversationCut", () => {
  const point = (id: string, prompt: string) => ({ id, prompt, at: 0, files: 0 });
  const turns = [
    { id: "t1", prompt: "one", lastUuid: "a1" },
    { id: "t2", prompt: "two", lastUuid: "a2" },
    { id: "t3", prompt: "three" },
  ];
  const placed = placeCheckpoints(turns, [point("c1", "one"), point("c2", "two"), point("c3", "Before rewinding")]);

  it("keeps the turns before the checkpoint and resumes after the last of them", () => {
    expect(conversationCut(turns, placed, "c2")).toEqual({ keep: 1, resumeAt: "a1" });
  });

  it("says why when the conversation can't go back there", () => {
    expect(conversationCut(turns, placed, "c1")).toHaveProperty("reason");
    expect(conversationCut(turns, placed, "c3")).toHaveProperty("reason");
    expect(conversationCut([turns[0], { id: "t2", prompt: "two" }, turns[2]], placed, "c3")).toHaveProperty("reason");
  });
});
