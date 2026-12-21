import { describe, expect, it } from "vitest";
import type { Card } from "./cards";
import { inColumn, moveBlocked, positionAt } from "./columns";

const card = (id: number, status: Card["status"], position: number): Card => ({
  id,
  title: `Card ${id}`,
  prompt: "",
  status,
  position,
  createdAt: 0,
  updatedAt: 0,
  sessionId: null,
  branch: null,
  costUsd: 0,
  runMs: 0,
  runningSince: null,
  filesChanged: null,
  linesAdded: null,
  linesRemoved: null,
  planFirst: false,
  plan: null,
  worktree: null,
  checks: null,
});

describe("inColumn", () => {
  it("keeps a column's cards in position order", () => {
    const cards = [card(1, "backlog", 2), card(2, "done", 0), card(3, "backlog", 0), card(4, "backlog", 0)];
    expect(inColumn(cards, "backlog").map((c) => c.id)).toEqual([3, 4, 1]);
    expect(inColumn(cards, "review")).toEqual([]);
  });
});

describe("positionAt", () => {
  const column = [{ position: 0 }, { position: 1 }, { position: 3 }];

  it("puts a card before, between or after its neighbours", () => {
    expect(positionAt(column, 0)).toBe(-1);
    expect(positionAt(column, 2)).toBe(2);
    expect(positionAt(column, 3)).toBe(4);
    expect(positionAt([], 0)).toBe(0);
  });
});

describe("moveBlocked", () => {
  it("lets you finish a card, put it back or reorder, but not run it by hand", () => {
    expect(moveBlocked("backlog", "done")).toBeNull();
    expect(moveBlocked("done", "backlog")).toBeNull();
    expect(moveBlocked("review", "review")).toBeNull();
    expect(moveBlocked("backlog", "running")).toBeNull();
    expect(moveBlocked("done", "running")).toBe("Start the task to run it");
    expect(moveBlocked("done", "review")).not.toBeNull();
  });
});
