import { createRoot, createSignal } from "solid-js";

/** Text another part of the app puts in the message box for the user to read and send. */
export const composerDraft = createRoot(() => {
  const [text, setText] = createSignal<string | null>(null);
  let between = "\n\n";
  return {
    text,
    /** What stands between the text and what was written already. */
    between: () => between,
    request(next: string, inline = false) {
      between = inline ? " " : "\n\n";
      setText(next);
    },
    clear: () => setText(null),
  };
});

export interface TerminalLines {
  sessionId: string;
  /** The terminal's name. */
  terminal: string;
  text: string;
  /** A page's errors come the same way. */
  from?: "terminal" | "page";
}

function waitingFor<T extends { sessionId: string }>() {
  return createRoot(() => {
    const [waiting, setWaiting] = createSignal<T[]>([]);
    return {
      waiting,
      add: (thing: T) => setWaiting((all) => [...all, thing]),
      take(sessionId: string) {
        const mine = waiting().filter((thing) => thing.sessionId === sessionId);
        if (mine.length) setWaiting((all) => all.filter((thing) => thing.sessionId !== sessionId));
        return mine;
      },
    };
  });
}

/** Lines from a terminal on their way to its session's message box. */
export const composerLines = waitingFor<TerminalLines>();

/** A part of the previewed page the user points at, with a picture of it. */
export interface PagePart {
  name: string;
  about: string;
  text?: string;
  picture?: Blob;
}

export interface PageParts {
  sessionId: string;
  parts: PagePart[];
}

/** Parts of a page on their way to its session's message box. */
export const composerParts = waitingFor<PageParts>();

/** Asks the message box to take the keyboard, such as when a pane beside the chat is done with it. */
export const composerFocus = createRoot(() => {
  const [asked, setAsked] = createSignal(0);
  return { asked, request: () => setAsked((n) => n + 1) };
});
