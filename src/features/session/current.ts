import { createRoot, createSignal } from "solid-js";
import type { EffortChoice } from "./effort";
import type { SessionMode } from "./protocol";

export interface SessionStart {
  prompt: string;
  mode?: SessionMode;
  model?: string;
  effort?: EffortChoice;
}

export interface ContinueFrom {
  title: string;
  branch: string;
  project: string;
}

export interface CurrentSession {
  id: string;
  saved: boolean;
  start?: SessionStart;
  continueFrom?: ContinueFrom;
}

export const current = createRoot(() => {
  const [session, setSession] = createSignal<CurrentSession>({ id: crypto.randomUUID(), saved: false });
  const [home, setHome] = createSignal<string | null>(null);
  const show = (next: CurrentSession) => {
    setHome(null);
    if (next.id !== session().id) setSession(next);
  };
  return {
    session,
    id: () => session().id,
    home,
    startNew: (start?: SessionStart) => show({ id: crypto.randomUUID(), saved: false, start }),
    continueIn: (from: ContinueFrom) => show({ id: crypto.randomUUID(), saved: false, continueFrom: from }),
    open: (id: string) => show({ id, saved: true }),
    showHome: (path: string) => void setHome(path),
  };
});
