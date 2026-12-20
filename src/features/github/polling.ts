import { createRoot, createSignal } from "solid-js";
import type { PullList } from "./pulls";

export const RUNNING_EVERY = 10_000;
export const OPEN_EVERY = 60_000;
export const AWAY_EVERY = 5 * 60_000;
const IDLE_AFTER = 5 * 60_000;

/** How long to wait before asking GitHub again. */
export function pollDelay(state: { away: boolean; running: boolean }) {
  if (state.away) return AWAY_EVERY;
  return state.running ? RUNNING_EVERY : OPEN_EVERY;
}

/** When the next check is due, never before GitHub said it may be asked again. */
export const dueAt = (lastTry: number, delay: number, limitedUntil: number | null) =>
  Math.max(lastTry + delay, limitedUntil ?? 0);

/**
 * Whether a check has to read the whole list. A cheap probe can only see pull requests change, not checks
 * finishing, so the list is read in full while checks run and at least every few minutes.
 */
export const needsFullRead = (running: boolean, fullAt: number | undefined, now: number) =>
  running || fullAt === undefined || now - fullAt >= AWAY_EVERY;

export const anyRunning = (list: PullList | undefined) =>
  list?.pulls.some((pull) => !pull.merged && (pull.checks?.running ?? 0) > 0) ?? false;

/** True while the window is hidden or nobody has touched it for a while. */
export const away = createRoot(() => {
  const [hidden, setHidden] = createSignal(typeof document !== "undefined" && document.hidden);
  const [idle, setIdle] = createSignal(false);
  if (typeof document === "undefined") return () => false;
  let timer = setTimeout(() => setIdle(true), IDLE_AFTER);
  const active = () => {
    setIdle(false);
    clearTimeout(timer);
    timer = setTimeout(() => setIdle(true), IDLE_AFTER);
  };
  for (const event of ["pointermove", "pointerdown", "keydown", "wheel"]) {
    addEventListener(event, active, { passive: true });
  }
  document.addEventListener("visibilitychange", () => {
    setHidden(document.hidden);
    if (!document.hidden) active();
  });
  return () => hidden() || idle();
});
