import type { Card } from "./cards";

/** A waiting card whose turn has come, in any project. */
export interface ReadyCard {
  card: Card;
  project: string;
  blocker: string;
}

/**
 * Puts the waiting cards that are ready in line each time it's called. A card gets one try per run
 * of the app, so one that can't start doesn't loop.
 */
export function createAutoStart(ready: () => Promise<ReadyCard[]>, start: (ready: ReadyCard) => Promise<void>) {
  const tried = new Set<number>();
  return async () => {
    const fresh = (await ready()).filter(({ card }) => !tried.has(card.id));
    for (const { card } of fresh) tried.add(card.id);
    await Promise.all(fresh.map((card) => start(card)));
  };
}
