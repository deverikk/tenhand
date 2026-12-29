import { createRoot } from "solid-js";
import { createStore } from "solid-js/store";

interface CardState {
  /** The card can be seen in the chat, so nothing else has to show the list. */
  onScreen: boolean;
  folded: boolean;
}

export const taskCards = createRoot(() => {
  const [cards, setCards] = createStore<Record<string, CardState>>({});
  const change = (id: string, state: Partial<CardState>) =>
    setCards(id, { ...(cards[id] ?? { onScreen: false, folded: false }), ...state });
  return {
    onScreen: (id: string) => cards[id]?.onScreen ?? false,
    folded: (id: string) => cards[id]?.folded ?? false,
    see: (id: string, onScreen: boolean) => change(id, { onScreen }),
    fold: (id: string, folded: boolean) => change(id, { folded }),
  };
});
