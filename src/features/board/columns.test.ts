import { describe, expect, it } from "vitest";
import type { Card } from "./cards";
import { canWaitFor, inColumn, inLine, moveBlocked, positionAt, waitingOn } from "./columns";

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
  waitsFor: null,
  autoStart: false,
  base: null,
  pullRepo: null,
  pullNumber: null,
  issueNumber: null,
  startFailure: null,
  selfStartedAt: null,
  queuePosition: null,
  startChoice: null,
  model: null,
  effort: null,
  permissionMode: null,
  notes: null,
  attachments: null,
  links: null,
});

describe("inColumn", () => {
  it("keeps a column's cards in position order", () => {
    const cards = [card(1, "backlog", 2), card(2, "done", 0), card(3, "backlog", 0), card(4, "backlog", 0)];
    expect(inColumn(cards, "backlog").map((c) => c.id)).toEqual([3, 4, 1]);
    expect(inColumn(cards, "review")).toEqual([]);
  });

  it("begins Backlog with the cards in line, in the order they start", () => {
    const queued = (id: number, queuePosition: number) => ({ ...card(id, "backlog", id), queuePosition });
    const cards = [card(1, "backlog", 0), queued(2, 5), queued(3, -1), card(4, "backlog", -2)];
    expect(inColumn(cards, "backlog").map((c) => c.id)).toEqual([3, 2, 4, 1]);
    expect(inLine(cards).map((c) => c.id)).toEqual([3, 2]);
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
    expect(moveBlocked("review", "running")).toBeNull();
    expect(moveBlocked("done", "running")).toBe("Start the task to run it");
    expect(moveBlocked("done", "review")).not.toBeNull();
  });
});

describe("waiting for another card", () => {
  const waits = (id: number, status: Card["status"], waitsFor: number | null) => ({ ...card(id, status, 0), waitsFor });

  it("holds a card back only while what it waits for isn't done", () => {
    const auth = waits(1, "running", null);
    const signIn = waits(2, "backlog", 1);
    expect(waitingOn(signIn, [auth, signIn])).toBe(auth);
    expect(waitingOn(signIn, [{ ...auth, status: "done" as const }, signIn])).toBeNull();
    expect(waitingOn(signIn, [signIn])).toBeNull();
    expect(waitingOn(auth, [auth, signIn])).toBeNull();
  });

  it("offers only cards that don't end up waiting on it", () => {
    const cards = [waits(1, "backlog", null), waits(2, "backlog", 1), waits(3, "backlog", 2), waits(4, "done", null)];
    expect(canWaitFor(1, cards[2], cards)).toBe(false);
    expect(canWaitFor(1, cards[0], cards)).toBe(false);
    expect(canWaitFor(3, cards[0], cards)).toBe(true);
    expect(canWaitFor(undefined, cards[3], cards)).toBe(false);
    expect(canWaitFor(undefined, cards[2], cards)).toBe(true);
  });
});
