import { createRoot, createSignal } from "solid-js";

/** Text another part of the app puts in the message box for the user to read and send. */
export const composerDraft = createRoot(() => {
  const [text, setText] = createSignal<string | null>(null);
  return { text, request: (next: string) => setText(next), clear: () => setText(null) };
});

export interface TerminalLines {
  sessionId: string;
  /** The terminal's name. */
  terminal: string;
  text: string;
  /** A page's errors come the same way. */
  from?: "terminal" | "page";
}

/** Lines from a terminal on their way to its session's message box. */
export const composerLines = createRoot(() => {
  const [waiting, setWaiting] = createSignal<TerminalLines[]>([]);
  return {
    waiting,
    add: (lines: TerminalLines) => setWaiting((all) => [...all, lines]),
    take(sessionId: string) {
      const mine = waiting().filter((lines) => lines.sessionId === sessionId);
      if (mine.length) setWaiting((all) => all.filter((lines) => lines.sessionId !== sessionId));
      return mine;
    },
  };
});

/** Asks the message box to take the keyboard, such as when a pane beside the chat is done with it. */
export const composerFocus = createRoot(() => {
  const [asked, setAsked] = createSignal(0);
  return { asked, request: () => setAsked((n) => n + 1) };
});
