import { createEffect, createSignal, onCleanup } from "solid-js";

export const SHIMMER_AFTER_MS = 300;
export const SLOW_AFTER_MS = 8000;

export type LoadPhase = "quiet" | "shimmer" | "slow";

export function createLoadPhase(loading: () => boolean) {
  const [phase, setPhase] = createSignal<LoadPhase>("quiet");
  let timers: ReturnType<typeof setTimeout>[] = [];
  const clear = () => {
    timers.forEach(clearTimeout);
    timers = [];
  };
  createEffect(() => {
    clear();
    setPhase("quiet");
    if (!loading()) return;
    timers = [
      setTimeout(() => setPhase("shimmer"), SHIMMER_AFTER_MS),
      setTimeout(() => setPhase("slow"), SLOW_AFTER_MS),
    ];
  });
  onCleanup(clear);
  return phase;
}
