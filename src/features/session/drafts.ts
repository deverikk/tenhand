import { invoke } from "@tauri-apps/api/core";
import { createEffect, createRoot, createSignal, onCleanup, untrack } from "solid-js";
import { ownWindow, tellWindow } from "../../core/ownWindow";
import type { Tray } from "./attachmentTray";
import { projectKey } from "./projects";
import type { Attachment } from "./protocol";

declare module "../../core/ownWindow" {
  interface WindowMessages {
    draft: Draft;
  }
}

const SAVE_AFTER_MS = 250;

export interface Draft {
  sessionId: string;
  text: string;
  attachments: Attachment[];
  folder: string | null;
  /** Written for a session that hasn't started. */
  unsaved: boolean;
  updatedAt: number;
}

const isEmpty = (draft: Pick<Draft, "text" | "attachments">) => !draft.text.trim() && !draft.attachments.length;

export function createDrafts(save: (draft: Draft) => void, delay = SAVE_AFTER_MS) {
  const [all, setAll] = createSignal<Record<string, Draft>>({});
  const [loaded, setLoaded] = createSignal(false);
  const waiting = new Map<string, Draft>();
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const carets = new Map<string, number>();

  const saveNow = (sessionId: string) => {
    const draft = waiting.get(sessionId);
    waiting.delete(sessionId);
    if (draft) save(draft);
  };

  const set = (draft: Omit<Draft, "updatedAt">) => {
    const { sessionId } = draft;
    const before = untrack(all)[sessionId];
    if (isEmpty(draft) && !before) return;
    const next = { ...draft, updatedAt: Date.now() };
    setAll(({ [sessionId]: _, ...rest }) => (isEmpty(draft) ? rest : { ...rest, [sessionId]: next }));
    clearTimeout(timers.get(sessionId));
    waiting.set(sessionId, isEmpty(next) ? { ...next, text: "" } : next);
    timers.set(
      sessionId,
      setTimeout(() => saveNow(sessionId), delay),
    );
  };

  return {
    loaded,
    get: (id: string): Draft | undefined => all()[id],
    /** Drafts written before these came in are newer. */
    load(saved: Draft[]) {
      setAll((now) => ({ ...Object.fromEntries(saved.map((draft) => [draft.sessionId, draft])), ...now }));
      setLoaded(true);
    },
    set,
    /** Takes a draft over as another window saved it. */
    adopt(draft: Draft) {
      const { sessionId } = draft;
      waiting.delete(sessionId);
      setAll(({ [sessionId]: _, ...rest }) => (isEmpty(draft) ? rest : { ...rest, [sessionId]: draft }));
    },
    saveAll: () => [...waiting.keys()].forEach(saveNow),
    clear(id: string) {
      const draft = untrack(all)[id];
      if (draft) set({ ...draft, text: "", attachments: [] });
    },
    caret: (id: string) => carets.get(id),
    setCaret: (id: string, at: number) => void carets.set(id, at),
    /** The message begun for a new session in a project. */
    unsavedIn: (folder: string | null): Draft | undefined =>
      Object.values(all())
        .filter((draft) => draft.unsaved && projectKey(draft.folder) === projectKey(folder))
        .sort((a, b) => b.updatedAt - a.updatedAt)[0],
  };
}

export const drafts = createRoot(() =>
  createDrafts((draft) => {
    if (ownWindow) tellWindow("main", "draft", draft);
    invoke("save_draft", { draft }).catch((error: unknown) => console.error("[drafts]", error));
  }),
);

export const loadDrafts = () =>
  invoke<Draft[]>("list_drafts")
    .catch((error: unknown) => {
      console.error("[drafts]", error);
      return [];
    })
    .then(drafts.load);

/** Brings a message box's draft back, and keeps it as it changes. */
export function keepDraft(options: {
  sessionId: string;
  text(): string;
  setText(text: string): void;
  tray: Tray;
  folder(): string | null;
  unsaved(): boolean;
  /** False while this draft would make no sense by itself. */
  keeps(): boolean;
  input(): HTMLTextAreaElement | undefined;
}) {
  const { sessionId, tray } = options;
  const [settled, setSettled] = createSignal(false);
  const save = () =>
    drafts.set({
      sessionId,
      text: options.text(),
      attachments: tray.ready(),
      folder: options.folder(),
      unsaved: options.unsaved(),
    });

  createEffect(() => {
    if (!drafts.loaded() || settled()) return;
    untrack(() => {
      const saved = drafts.get(sessionId);
      if (saved && options.keeps() && !options.text() && !tray.items().length) {
        options.setText(saved.text);
        void tray.bringBack(saved.attachments);
        const at = drafts.caret(sessionId) ?? saved.text.length;
        queueMicrotask(() => options.input()?.setSelectionRange(at, at));
      }
      setSettled(true);
    });
  });
  createEffect(() => settled() && options.keeps() && save());
  onCleanup(() => {
    if (!options.keeps()) return tray.discard();
    drafts.setCaret(sessionId, options.input()?.selectionStart ?? options.text().length);
    if (tray.items().some(({ state }) => state === "working")) void tray.settle().then(save);
  });
}
