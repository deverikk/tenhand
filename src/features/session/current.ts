import { createRoot, createSignal } from "solid-js";

export const current = createRoot(() => {
  const [id, setId] = createSignal(crypto.randomUUID());
  const [busy, setBusy] = createSignal(false);
  return {
    id,
    busy,
    setBusy,
    // Leaving a reply mid-run would strand its permission prompts, so a new session waits for it.
    startNew() {
      if (busy()) return false;
      setId(crypto.randomUUID());
      return true;
    },
  };
});
