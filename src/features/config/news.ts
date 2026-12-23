import { invoke } from "@tauri-apps/api/core";
import { createSignal } from "solid-js";
import { drafts } from "./drafts";

const JUST_NOW = 60_000;
const SETTLING = 1500;

let working = 0;
let mineUntil = 0;

/** Changes a file on your behalf, so it isn't news when the disk says so. */
export async function change<T = void>(command: string, args: Record<string, unknown>): Promise<T> {
  working++;
  try {
    return await invoke<T>(command, args);
  } finally {
    working--;
    mineUntil = Date.now() + SETTLING;
  }
}

/** Whether the disk is being watched, so what's shown is what's there. */
export const [watching, setWatching] = createSignal(false);
export const [now, setNow] = createSignal(Date.now());

interface Note {
  what: "Added" | "Changed";
  /** Null when it happened while nobody watched. */
  at: number | null;
}

/** Which files in a list were added or changed by something other than you, until you've looked. */
export function createNews() {
  let last: { scope: string; texts: Map<string, string> } | null = null;
  const [notes, setNotes] = createSignal<Record<string, Note>>({});

  return {
    see(scope: string, found: [key: string, text: string][]) {
      const texts = new Map(found);
      const before = last?.scope === scope ? last.texts : null;
      last = { scope, texts };
      if (!before) return setNotes({});
      if (working || Date.now() < mineUntil) {
        const untouched = Object.entries(notes()).filter(([key]) => before.get(key) === texts.get(key));
        return setNotes(Object.fromEntries(untouched));
      }
      for (const key of before.keys()) if (!texts.has(key)) drafts.loseFile(key);
      const at = watching() ? Date.now() : null;
      const news = found
        .filter(([key, text]) => before.get(key) !== text)
        .map(([key]): [string, Note] => [key, { what: before.has(key) ? "Changed" : "Added", at }]);
      if (!news.length) return;
      setNow(Date.now());
      setNotes((all) => ({ ...all, ...Object.fromEntries(news) }));
    },
    /** The open one has been looked at after a while. */
    note(key: string, isOpen: boolean): string | undefined {
      const note = notes()[key];
      if (!note) return;
      if (note.at !== null && now() - note.at < JUST_NOW) return `${note.what} just now`;
      return isOpen ? undefined : `${note.what} since you looked`;
    },
    looked(key?: string) {
      if (!key || !(key in notes())) return;
      setNotes(({ [key]: _, ...rest }) => rest);
    },
  };
}
