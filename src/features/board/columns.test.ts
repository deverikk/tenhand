import { describe, expect, it } from "vitest";
import type { Card } from "./cards";
import { inColumn } from "./columns";

const card = (id: number, status: Card["status"], position: number): Card => ({
  id,
  title: `Card ${id}`,
  prompt: "",
  status,
  position,
  createdAt: 0,
  updatedAt: 0,
});

describe("inColumn", () => {
  it("keeps a column's cards in position order", () => {
    const cards = [card(1, "backlog", 2), card(2, "done", 0), card(3, "backlog", 0), card(4, "backlog", 0)];
    expect(inColumn(cards, "backlog").map((c) => c.id)).toEqual([3, 4, 1]);
    expect(inColumn(cards, "review")).toEqual([]);
  });
});
