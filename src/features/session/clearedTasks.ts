import { createRoot, createSignal } from "solid-js";

const KEY = "tenhand.session.clearedTasks";
const MOST = 200;

function load(): string[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(stored) ? stored.filter((key): key is string => typeof key === "string") : [];
  } catch {
    return [];
  }
}

/** Unfinished task lists the user put away. */
export const clearedTasks = createRoot(() => {
  const [keys, setKeys] = createSignal(load());
  return {
    has: (key: string) => keys().includes(key),
    add: (key: string) => {
      setKeys((all) => [...all, key].slice(-MOST));
      localStorage.setItem(KEY, JSON.stringify(keys()));
    },
  };
});
