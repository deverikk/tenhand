import { createComputed, createSignal, on, onCleanup, untrack } from "solid-js";

// Follows a fast-changing source at most once per frame. An empty value passes at once,
// so text that just moved elsewhere isn't shown twice for a frame.
export function perFrame(source: () => string): () => string {
  const [value, setValue] = createSignal(untrack(source));
  let frame = 0;
  const cancel = () => {
    cancelAnimationFrame(frame);
    frame = 0;
  };

  createComputed(
    on(
      source,
      (next) => {
        if (!next) {
          cancel();
          setValue("");
        } else if (!frame) {
          frame = requestAnimationFrame(() => {
            frame = 0;
            setValue(untrack(source));
          });
        }
      },
      { defer: true },
    ),
  );
  onCleanup(cancel);
  return value;
}
