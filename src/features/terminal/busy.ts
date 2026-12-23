import { invoke } from "@tauri-apps/api/core";
import { createRoot, createSignal } from "solid-js";

const EVERY = 1000;

interface Busy {
  id: string;
  program: string;
}

const read = () => invoke<Busy[]>("busy_terminals");

/** Which terminals run a command now. */
export const busy = createRoot(() => {
  const [programs, setPrograms] = createSignal<Record<string, string>>({});
  const watched = new Map<string, (program: string) => void>();
  let seenOnce = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | undefined;

  const look = async () => {
    const found = await read().catch((error): Busy[] => {
      console.error("[terminal] could not see what runs", error);
      return [];
    });
    // A prompt that asks Git for the branch has a child for a moment, so only what stays counts.
    const staying = found.filter(({ id }) => watched.has(id) && (seenOnce.has(id) || id in programs()));
    const began = staying.filter(({ id }) => !(id in programs()));
    seenOnce = new Set(found.map(({ id }) => id));
    const next = Object.fromEntries(staying.map(({ id, program }) => [id, program]));
    if (JSON.stringify(next) !== JSON.stringify(programs())) setPrograms(next);
    for (const { id, program } of began) watched.get(id)?.(program);
    timer = watched.size ? setTimeout(look, EVERY) : undefined;
  };

  return {
    program: (id: string): string | undefined => programs()[id],
    /** Asks right away instead of waiting for the next look. */
    check: (id: string) =>
      read()
        .then((found) => found.find((other) => other.id === id)?.program ?? null)
        .catch(() => programs()[id] ?? null),
    watch(id: string, began: (program: string) => void) {
      watched.set(id, began);
      timer ??= setTimeout(look, EVERY);
    },
    unwatch(id: string) {
      watched.delete(id);
      const { [id]: _, ...others } = programs();
      setPrograms(others);
    },
  };
});
