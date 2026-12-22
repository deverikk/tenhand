import { describe, expect, it, vi } from "vitest";
import { createAutoStart, type ReadyCard } from "./autoStart";
import type { Card } from "./cards";

const ready = (id: number, project: string) => ({ card: { id } as Card, project, blocker: "Errors" }) as ReadyCard;

describe("createAutoStart", () => {
  it("starts ready cards of every project, each in its own", async () => {
    const start = vi.fn(async () => {});
    const cards = [ready(1, "C:\\app"), ready(2, "C:\\client-web")];
    await createAutoStart(async () => cards, start)();
    expect(start.mock.calls).toEqual([[cards[0]], [cards[1]]]);
  });

  it("starts a card once, even when asked again before it has started", async () => {
    const start = vi.fn(async () => {});
    const startWaiting = createAutoStart(async () => [ready(1, "C:\\app")], start);
    await Promise.all([startWaiting(), startWaiting()]);
    await startWaiting();
    expect(start).toHaveBeenCalledTimes(1);
  });

  it("doesn't try a card again after it failed, and still starts the others", async () => {
    const start = vi.fn(async ({ card }: ReadyCard) => {
      if (card.id === 1) throw new Error("the disk is full");
    });
    const cards = [ready(1, "C:\\app"), ready(2, "C:\\app")];
    const startWaiting = createAutoStart(async () => cards, start);
    await expect(startWaiting()).rejects.toThrow("the disk is full");
    cards.push(ready(3, "C:\\app"));
    await startWaiting();
    expect(start.mock.calls.map(([{ card }]) => card.id)).toEqual([1, 2, 3]);
  });
});
