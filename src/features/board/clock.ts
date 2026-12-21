import { createRoot, createSignal } from "solid-js";

const TICK = 30_000;

// Card times read in whole minutes, so one shared tick is enough.
export const now = createRoot(() => {
  const [time, setTime] = createSignal(Date.now());
  setInterval(() => setTime(Date.now()), TICK);
  return time;
});
