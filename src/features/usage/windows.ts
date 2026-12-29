import type { PlanLimit } from "../session/protocol";

/** One limit until it resets. */
export interface LimitWindow {
  id: string;
  resetsAt: number;
}

// The reset time of the same window differs a little between readings.
const SAME_MS = 30 * 60 * 1000;

export const windowOf = ({ id, resetsAt }: PlanLimit): LimitWindow => ({
  id,
  resetsAt: resetsAt ? Date.parse(resetsAt) : 0,
});

export const has = (windows: LimitWindow[], one: LimitWindow) =>
  windows.some(({ id, resetsAt }) => id === one.id && Math.abs(resetsAt - one.resetsAt) < SAME_MS);

/** Remembers windows across restarts, until they have passed. */
export function savedWindows(key: string) {
  const load = (): LimitWindow[] => {
    try {
      const saved = JSON.parse(localStorage.getItem(key) ?? "[]");
      return Array.isArray(saved) ? saved : [];
    } catch {
      return [];
    }
  };
  return {
    load,
    add(windows: LimitWindow[], now: number) {
      const kept = load().filter(({ resetsAt }) => !resetsAt || resetsAt > now - SAME_MS);
      const all = [...kept, ...windows.filter((one) => !has(kept, one))];
      localStorage.setItem(key, JSON.stringify(all));
      return all;
    },
  };
}
