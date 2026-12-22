import { createRoot, createSignal } from "solid-js";

/** Text another part of the app puts in the message box for the user to read and send. */
export const composerDraft = createRoot(() => {
  const [text, setText] = createSignal<string | null>(null);
  return { text, request: (next: string) => setText(next), clear: () => setText(null) };
});

/** Asks the message box to take the keyboard, such as when a pane beside the chat is done with it. */
export const composerFocus = createRoot(() => {
  const [asked, setAsked] = createSignal(0);
  return { asked, request: () => setAsked((n) => n + 1) };
});
