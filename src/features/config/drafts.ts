import { createRoot, createSignal } from "solid-js";

export interface Draft {
  text: string;
  /** What was on disk when the edit began, or null for a file that doesn't exist yet. */
  before: string | null;
}

const KEY = "tenhand.config.drafts";

export function parseDrafts(raw: string | null): Record<string, Draft> {
  try {
    const saved: unknown = JSON.parse(raw ?? "{}");
    if (typeof saved !== "object" || saved === null) return {};
    return Object.fromEntries(
      Object.entries(saved).filter(([, draft]) => {
        const { text, before } = (draft ?? {}) as Record<string, unknown>;
        return typeof text === "string" && (before === null || typeof before === "string");
      }),
    );
  } catch {
    return {};
  }
}

/** Unsaved text, kept while you look at other files and after a restart. */
export const drafts = createRoot(() => {
  const [all, setAll] = createSignal(parseDrafts(localStorage.getItem(KEY)));
  const change = (next: Record<string, Draft>) => {
    setAll(next);
    localStorage.setItem(KEY, JSON.stringify(next));
  };
  const drop = (path: string) => {
    const { [path]: _, ...rest } = all();
    change(rest);
  };
  return {
    all,
    get: (path: string): Draft | undefined => all()[path],
    /** Text that matches the disk is no draft. */
    write(path: string, text: string, onDisk: string | null) {
      const before = all()[path] ? all()[path].before : onDisk;
      if (text === before) drop(path);
      else change({ ...all(), [path]: { text, before } });
    },
    /** Keeps the text and accepts what the file has become. */
    rebase: (path: string, before: string) => {
      const draft = all()[path];
      if (draft) change({ ...all(), [path]: { ...draft, before } });
    },
    /** Its file is gone, so saving it makes a new one. */
    loseFile(path: string) {
      const draft = all()[path];
      if (draft) change({ ...all(), [path]: { ...draft, before: null } });
    },
    drop,
  };
});
