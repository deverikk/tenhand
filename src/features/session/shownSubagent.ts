import { createRoot, createSignal } from "solid-js";

/** The subagent followed beside the chat, for each session, by the step that started it. */
export const shownSubagents = createRoot(() => {
  const [shown, setShown] = createSignal<ReadonlyMap<string, string>>(new Map());
  return {
    get: (sessionId: string) => shown().get(sessionId) ?? null,
    show: (sessionId: string, toolId: string) => setShown((all) => new Map(all).set(sessionId, toolId)),
  };
});
