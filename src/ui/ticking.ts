import { createSignal, onCleanup } from "solid-js";

/** The time, kept current while the component using it is shown. */
export function createTicking(every = 1000) {
  const [now, setNow] = createSignal(Date.now());
  const timer = setInterval(() => setNow(Date.now()), every);
  onCleanup(() => clearInterval(timer));
  return now;
}
