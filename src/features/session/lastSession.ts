import { storedSettings } from "../../core";
import { loadSplit } from "./savedSplit";

const KEY = "tenhand.session.last";

export type StartWith = "last" | "new";

export const START_LABELS: Record<StartWith, string> = {
  last: "The session you had open",
  new: "A new session",
};

export const startSettings = storedSettings("tenhand.start", (raw): { open: StartWith } => ({
  open: raw?.includes('"new"') ? "new" : "last",
}));

export const lastSession = {
  /** Empty when a new session was on screen. */
  note: (id: string) => localStorage.setItem(KEY, id),
  /** What to open first: two side by side, one, or nothing. */
  reopen(): { ids: string[]; active: number } | null {
    if (startSettings.value().open === "new") return null;
    const split = loadSplit();
    const id = localStorage.getItem(KEY);
    return split ?? (id ? { ids: [id], active: 0 } : null);
  },
};
