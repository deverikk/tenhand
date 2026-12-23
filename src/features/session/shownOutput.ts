import { createRoot, createSignal } from "solid-js";

export interface ShownOutput {
  title: string;
  /** As the step returned it, with the colours a program asked for. */
  text: string;
  /** The background task to follow, whose output is still being written. */
  task?: string;
}

/** The output open in the output pane, for each session. */
export const shownOutputs = createRoot(() => {
  const [outputs, setOutputs] = createSignal<ReadonlyMap<string, ShownOutput>>(new Map());
  return {
    get: (sessionId: string) => outputs().get(sessionId) ?? null,
    show: (sessionId: string, output: ShownOutput) => setOutputs((all) => new Map(all).set(sessionId, output)),
  };
});
