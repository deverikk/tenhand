import { createRoot, createSignal } from "solid-js";

export interface CurrentSession {
  id: string;
  saved: boolean;
}

export const current = createRoot(() => {
  const [session, setSession] = createSignal<CurrentSession>({ id: crypto.randomUUID(), saved: false });
  const [busy, setBusy] = createSignal(false);
  // Leaving a reply mid-run would strand its permission prompts, so switching waits for it.
  const show = (next: CurrentSession) => {
    if (busy()) return false;
    setSession(next);
    return true;
  };
  return {
    session,
    id: () => session().id,
    busy,
    setBusy,
    startNew: () => show({ id: crypto.randomUUID(), saved: false }),
    open: (id: string) => id === session().id || show({ id, saved: true }),
  };
});
