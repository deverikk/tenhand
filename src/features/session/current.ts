import { createRoot, createSignal } from "solid-js";
import type { EffortChoice } from "./effort";
import type { SessionMode } from "./protocol";

export interface SessionStart {
  prompt: string;
  mode?: SessionMode;
  model?: string;
  effort?: EffortChoice;
}

export interface ContinueFrom {
  title: string;
  branch: string;
  project: string;
}

export interface CurrentSession {
  id: string;
  saved: boolean;
  start?: SessionStart;
  continueFrom?: ContinueFrom;
}

type PageKind = "home" | "worktrees" | "running";

type Page = { kind: PageKind; path: string } | { kind: "review"; sessionId: string };

export const current = createRoot(() => {
  const [session, setSession] = createSignal<CurrentSession>({ id: crypto.randomUUID(), saved: false });
  const [page, setPage] = createSignal<Page | null>(null);
  const pagePath = (kind: PageKind) => {
    const shown = page();
    return shown?.kind === kind ? shown.path : null;
  };
  const reviewing = () => {
    const shown = page();
    return shown?.kind === "review" ? shown.sessionId : null;
  };
  const show = (next: CurrentSession) => {
    const fromPage = page() !== null;
    setPage(null);
    if (next.id !== session().id || (fromPage && next.saved && !session().saved)) setSession(next);
  };
  return {
    session,
    id: () => session().id,
    home: () => pagePath("home"),
    worktrees: () => pagePath("worktrees"),
    running: () => pagePath("running"),
    review: reviewing,
    onPage: () => page() !== null,
    startNew: (start?: SessionStart) => show({ id: crypto.randomUUID(), saved: false, start }),
    continueIn: (from: ContinueFrom) => show({ id: crypto.randomUUID(), saved: false, continueFrom: from }),
    open: (id: string) => show({ id, saved: true }),
    showHome: (path: string) => void setPage({ kind: "home", path }),
    showWorktrees: (path: string) => void setPage({ kind: "worktrees", path }),
    showRunning: (path: string) => void setPage({ kind: "running", path }),
    showReview: (sessionId: string) => void setPage({ kind: "review", sessionId }),
  };
});
