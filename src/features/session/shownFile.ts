import { createRoot, createSignal } from "solid-js";

export interface ShownFile {
  path: string;
  /** Relative to the session's folder, or the full path when it's outside. */
  shown: string;
  outside: boolean;
  line: number | null;
  endLine: number | null;
  /** What the line said when the message was written. */
  remembered: string | null;
  /** Code from a reply to compare the file with. */
  code?: string;
  /** The folder it has to be in, links followed. */
  folder?: string;
  /** Leaves the keyboard where it is. */
  quiet?: boolean;
}

/** The file open in the file pane, for each session. */
export const shownFiles = createRoot(() => {
  const [files, setFiles] = createSignal<ReadonlyMap<string, ShownFile>>(new Map());
  return {
    get: (sessionId: string) => files().get(sessionId) ?? null,
    show: (sessionId: string, file: ShownFile) => setFiles((all) => new Map(all).set(sessionId, file)),
    close: (sessionId: string) =>
      setFiles((all) => {
        const next = new Map(all);
        next.delete(sessionId);
        return next;
      }),
  };
});
