import { createRoot, createSignal } from "solid-js";

export function createSelection() {
  const [ids, setIds] = createSignal<string[]>([]);
  const [started, setStarted] = createSignal(false);
  let anchor: string | null = null;
  return {
    ids,
    has: (id: string) => ids().includes(id),
    /** Whether a click picks a session in place of opening it. */
    on: () => started() || ids().length > 0,
    start: () => setStarted(true),
    set: (next: string[]) => {
      anchor = null;
      setIds(next);
    },
    toggle(id: string) {
      anchor = id;
      setIds((list) => (list.includes(id) ? list.filter((other) => other !== id) : [...list, id]));
    },
    /** Adds everything from the last one picked, or `from`, up to this one. */
    extend(id: string, listed: string[], from?: string | null) {
      const start = [anchor, from].find((one) => one && listed.includes(one)) ?? id;
      const [a, b] = [listed.indexOf(start), listed.indexOf(id)].sort((x, y) => x - y);
      anchor = start;
      setIds((list) => [...new Set([...list, ...listed.slice(a, b + 1)])]);
    },
    /** Drops the ones that can't be seen any more, so nothing out of sight is archived or deleted. */
    keep(listed: string[]) {
      setIds((list) => (list.every((id) => listed.includes(id)) ? list : list.filter((id) => listed.includes(id))));
    },
    clear() {
      anchor = null;
      setStarted(false);
      setIds((list) => (list.length ? [] : list));
    },
  };
}

export const selection = createRoot(createSelection);
