import { createRoot, createSignal } from "solid-js";

/** Text another part of the app puts in the message box for the user to read and send. */
export const composerDraft = createRoot(() => {
  const [text, setText] = createSignal<string | null>(null);
  return { text, request: (next: string) => setText(next), clear: () => setText(null) };
});
