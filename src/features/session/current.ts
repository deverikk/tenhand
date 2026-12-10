import { createRoot, createSignal } from "solid-js";
import type { EffortChoice } from "./effort";
import type { SessionMode } from "./protocol";

export interface SessionStart {
  prompt: string;
  mode?: SessionMode;
  model?: string;
  effort?: EffortChoice;
}

export interface CurrentSession {
  id: string;
  saved: boolean;
  start?: SessionStart;
}

export const current = createRoot(() => {
  const [session, setSession] = createSignal<CurrentSession>({ id: crypto.randomUUID(), saved: false });
  const [home, setHome] = createSignal<string | null>(null);
  const [busy, setBusy] = createSignal(false);
  // Leaving a reply mid-run would strand its permission prompts, so switching waits for it.
  const show = (next: CurrentSession) => {
    if (next.id === session().id && !home()) return true;
    if (busy()) return false;
    setHome(null);
    if (next.id !== session().id) setSession(next);
    return true;
  };
  return {
    session,
    id: () => session().id,
    home,
    busy,
    setBusy,
    startNew: (start?: SessionStart) => show({ id: crypto.randomUUID(), saved: false, start }),
    open: (id: string) => show({ id, saved: true }),
    showHome(path: string) {
      if (busy()) return false;
      setHome(path);
      return true;
    },
  };
});
