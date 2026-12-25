import { createEffect, createRoot, createSignal, onCleanup } from "solid-js";
import { commands, type Command } from "../../core";
import { current } from "./current";

interface Offer {
  sessionId: string;
  commands: Command[];
}

const [offers, setOffers] = createSignal<readonly Offer[]>([]);

// Two sessions side by side have the same commands, so only those of the side in use are registered.
createRoot(() =>
  createEffect(() => {
    const id = current.id();
    const mine = offers().filter(({ sessionId }) => sessionId === id);
    const registered = mine.flatMap((offer) => offer.commands.map((command) => commands.register(command)));
    onCleanup(() => registered.forEach((command) => command.dispose()));
  }),
);

/** Commands that work while a session is the one in use, for as long as its owner lives. */
export function offerCommands(sessionId: string, own: Command[]) {
  const offer = { sessionId, commands: own };
  setOffers((all) => [...all, offer]);
  onCleanup(() => setOffers((all) => all.filter((other) => other !== offer)));
}
