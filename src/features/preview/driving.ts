import { createSignal } from "solid-js";

function createDriving() {
  const [now, setNow] = createSignal<ReadonlyMap<string, string>>(new Map());
  const [used, setUsed] = createSignal<ReadonlySet<string>>(new Set());

  return {
    /** What Claude is doing in the session's preview at this moment. */
    of: (sessionId: string) => now().get(sessionId) ?? null,
    /** Claude used the preview in the turn it is working on. */
    uses: (sessionId: string) => used().has(sessionId),
    start(sessionId: string, label: string) {
      setNow((all) => new Map(all).set(sessionId, label));
      if (!used().has(sessionId)) setUsed((all) => new Set(all).add(sessionId));
    },
    stop(sessionId: string) {
      if (now().has(sessionId)) setNow((all) => new Map([...all].filter(([id]) => id !== sessionId)));
    },
    turnEnded(sessionId: string) {
      if (used().has(sessionId)) setUsed((all) => new Set([...all].filter((id) => id !== sessionId)));
    },
  };
}

export const driving = createDriving();
