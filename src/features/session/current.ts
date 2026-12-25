import { ownWindow, runInMain } from "../../core/ownWindow";
import { ownWindows } from "../../core/ownWindows";
import { batch, createMemo, createRoot, createSignal } from "solid-js";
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

export type Side = "left" | "right";

interface Sides {
  /** One session, or two side by side with the left one first. */
  all: CurrentSession[];
  /** The side being typed in, which everything beside the chat follows. */
  active: number;
}

const replaced = (all: CurrentSession[], at: number, next: CurrentSession) =>
  all.map((side, index) => (index === at ? next : side));

const state = createRoot(() => {
  let begun: () => string | undefined = () => undefined;
  const [sides, setSides] = createSignal<Sides>({ all: [{ id: crypto.randomUUID(), saved: false }], active: 0 });
  const [narrow, setNarrow] = createSignal(false);
  const session = createMemo(() => sides().all[sides().active]);
  const split = () => sides().all.length > 1;
  const sideOf = (id: string) => sides().all.findIndex((side) => side.id === id);
  const activate = (active: number) => {
    if (sides().all[active] && active !== sides().active) setSides(({ all }) => ({ all, active }));
  };
  const [page, setPage] = createSignal<Page | null>(null);
  const pagePath = (kind: PageKind) => {
    const shown = page();
    return shown?.kind === kind ? shown.path : null;
  };
  const show = (next: CurrentSession) => {
    const fromPage = page() !== null;
    batch(() => {
      setPage(null);
      if (sideOf(next.id) >= 0) activate(sideOf(next.id));
      if (next.id !== session().id || next.start || (fromPage && next.saved && !session().saved)) {
        setSides(({ all, active }) => ({ all: replaced(all, active, next), active }));
      }
    });
  };
  /** Puts a session beside the one on screen, or in place of the side given. */
  const openBeside = (id: string, side?: Side) =>
    batch(() => {
      setPage(null);
      const { all, active } = sides();
      const open = sideOf(id);
      const to = side === "left" ? 0 : 1;
      if (open >= 0) {
        // Dropped on the other half, the two change places.
        if (split() && side && open !== to) setSides({ all: [all[1], all[0]], active: to });
        else activate(open);
        return;
      }
      const next: CurrentSession = { id, saved: true };
      if (split()) {
        const at = side ? to : active;
        setSides({ all: replaced(all, at, next), active: at });
      } else setSides({ all: to === 0 ? [next, all[0]] : [all[0], next], active: to });
    });
  return {
    session,
    id: () => session().id,
    sides: () => sides().all,
    active: () => sides().active,
    split,
    /** Too little room for two, so only one shows at a time. */
    narrow,
    setNarrow,
    isOpen: (id: string) => sideOf(id) >= 0,
    /** The sessions whose chat can be seen. */
    visible: () => (page() ? [] : split() && !narrow() ? sides().all.map((side) => side.id) : [session().id]),
    activate,
    openBeside,
    /** Closes only the view: what runs in it goes on. */
    closeSide(id: string) {
      const at = sideOf(id);
      if (at >= 0 && split()) setSides(({ all }) => ({ all: all.filter((_, index) => index !== at), active: 0 }));
    },
    restore: (ids: string[], active: number) =>
      void setSides({ all: ids.map((id) => ({ id, saved: true })), active: Math.min(active, ids.length - 1) }),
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

const inMain =
  (method: string) =>
  (...args: unknown[]) =>
    void runInMain("session.inMain", { method, args }).catch((error: unknown) => console.error("[session]", error));

const MAIN_VIEW = [
  "startNew",
  "continueIn",
  "startOnBranch",
  "startInSamePlace",
  "open",
  "openBeside",
  "showHome",
  "showWorktrees",
  "showRunning",
  "showSettings",
] as const;

/** Changes what the main window shows, as another window asked. */
export const changeView = ({ method, args }: { method: string; args: unknown[] }) =>
  MAIN_VIEW.some((name) => name === method) &&
  (current as unknown as Record<string, (...args: unknown[]) => void>)[method](...args);

/** Stands for a project when a page shows them all. */
export const ALL_PROJECTS = "*";

/** What is on screen. A window of its own keeps its session, and opens everything else in the main one. */
export const current: typeof state = ownWindow
  ? { ...state, ...Object.fromEntries(MAIN_VIEW.map((method) => [method, inMain(method)])) }
  : {
      ...state,
      open: (id) => void (ownWindows.focus(id) || state.open(id)),
      openBeside: (id, side) => void (ownWindows.focus(id) || state.openBeside(id, side)),
    };
