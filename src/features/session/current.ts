import { createRoot, createSignal } from "solid-js";
import type { EffortChoice } from "./effort";
import type { Attachment, SessionMode } from "./protocol";

export interface SessionStart {
  /** Known beforehand when attachments are already kept under it. */
  id?: string;
  prompt: string;
  attachments?: Attachment[];
  mode?: SessionMode;
  model?: string;
  effort?: EffortChoice;
}

export interface ContinueFrom {
  title: string;
  branch: string;
  project: string;
}

/** A new session that works on an existing branch, such as a pull request's, with a message ready. */
export interface OnBranch {
  title: string;
  branch: string;
  project: string;
  draft: string;
}

/** A new session in the folder another one worked in, picking up where that one got too long. */
export interface SamePlace {
  title: string;
  folder: string;
  worktree: { path: string; base: string | null; branch: string | null; port: number | null } | null;
  /** Sends the message as it is, without pointing back to the other session. */
  fresh?: boolean;
}

export interface CurrentSession {
  id: string;
  saved: boolean;
  start?: SessionStart;
  continueFrom?: ContinueFrom;
  onBranch?: OnBranch;
  samePlace?: SamePlace;
}

type PageKind = "home" | "worktrees" | "running" | "settings";

type Page = { kind: PageKind; path: string };

export const current = createRoot(() => {
  let begun: () => string | undefined = () => undefined;
  const [session, setSession] = createSignal<CurrentSession>({ id: crypto.randomUUID(), saved: false });
  const [page, setPage] = createSignal<Page | null>(null);
  const pagePath = (kind: PageKind) => {
    const shown = page();
    return shown?.kind === kind ? shown.path : null;
  };
  const show = (next: CurrentSession) => {
    const fromPage = page() !== null;
    setPage(null);
    if (next.id !== session().id || next.start || (fromPage && next.saved && !session().saved)) setSession(next);
  };
  return {
    session,
    id: () => session().id,
    home: () => pagePath("home"),
    worktrees: () => pagePath("worktrees"),
    running: () => pagePath("running"),
    settings: () => pagePath("settings"),
    onPage: () => page() !== null,
    startNew: (start?: SessionStart) =>
      show({ id: start?.id ?? (start ? undefined : begun()) ?? crypto.randomUUID(), saved: false, start }),
    /** Finds the new session a message was begun for, so that starting one goes on with it. */
    findBegun: (find: () => string | undefined) => void (begun = find),
    continueIn: (from: ContinueFrom) => show({ id: crypto.randomUUID(), saved: false, continueFrom: from }),
    startOnBranch: (on: OnBranch) => show({ id: crypto.randomUUID(), saved: false, onBranch: on }),
    startInSamePlace: (place: SamePlace, start?: SessionStart) =>
      show({ id: crypto.randomUUID(), saved: false, samePlace: place, start }),
    open: (id: string) => show({ id, saved: true }),
    showHome: (path: string) => void setPage({ kind: "home", path }),
    showWorktrees: (path: string) => void setPage({ kind: "worktrees", path }),
    showRunning: (path: string) => void setPage({ kind: "running", path }),
    showSettings: (path: string) => void setPage({ kind: "settings", path }),
  };
});
