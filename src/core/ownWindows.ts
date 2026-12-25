import { invoke } from "@tauri-apps/api/core";
import { createRoot, createSignal } from "solid-js";
import { windowLabel, type OwnWindow } from "./ownWindow";

const KEY = "tenhand.ownWindows";
const SIZE = { width: 560, height: 760 };
const PANE_SIZE = { width: 820, height: 560 };
const ON_TOP = "tenhand.onTop:";

export type SavedWindow = Pick<OwnWindow, "sessionId" | "pane">;

export function parseWindows(raw: string | null): SavedWindow[] {
  try {
    const all: unknown = JSON.parse(raw ?? "[]");
    if (!Array.isArray(all)) return [];
    return all
      .filter((one) => typeof one?.sessionId === "string" && (one.pane === null || typeof one.pane === "string"))
      .map(({ sessionId, pane }) => ({ sessionId, pane }));
  } catch {
    return [];
  }
}

const report = (error: unknown) => console.error("[window]", error);

export const onTop = {
  get: (label: string) => localStorage.getItem(ON_TOP + label) !== null,
  set: (label: string, on: boolean) =>
    on ? localStorage.setItem(ON_TOP + label, "1") : localStorage.removeItem(ON_TOP + label),
};

/** The windows beside the main one, which keeps the list. */
export const ownWindows = createRoot(() => {
  const [all, setAll] = createSignal<readonly OwnWindow[]>([]);
  const [focused, setFocused] = createSignal<string | null>(null);

  const update = (next: readonly OwnWindow[]) => {
    setAll(next);
    localStorage.setItem(KEY, JSON.stringify(next.map(({ sessionId, pane }) => ({ sessionId, pane }))));
  };
  const find = (sessionId: string, pane: string | null = null) =>
    all().find((one) => one.sessionId === sessionId && one.pane === pane);
  const focus = (sessionId: string, pane: string | null = null) => {
    const window = find(sessionId, pane);
    if (window) invoke("focus_own_window", { label: window.label }).catch(report);
    return !!window;
  };
  const forget = (label: string) => {
    onTop.set(label, false);
    if (focused() === label) setFocused(null);
    if (all().some((one) => one.label === label)) update(all().filter((one) => one.label !== label));
  };

  return {
    all,
    /** Open when Tenhand was last closed. */
    saved: () => parseWindows(localStorage.getItem(KEY)),
    /** Whether a session is in a window of its own, or one of its panes is. */
    has: (sessionId: string, pane: string | null = null) => !!find(sessionId, pane),
    focused,
    setFocused,
    focus,
    async open({ sessionId, pane }: SavedWindow, title: string, at?: [number, number]) {
      if (focus(sessionId, pane)) return;
      const label = windowLabel(sessionId, pane);
      const query = new URLSearchParams({ session: sessionId, ...(pane ? { pane } : {}) }).toString();
      update([...all(), { sessionId, pane, label }]);
      try {
        const size = pane ? PANE_SIZE : SIZE;
        await invoke("open_own_window", { request: { label, query, title, at: at ?? null, ...size } });
      } catch (error) {
        forget(label);
        throw error;
      }
    },
    forget,
    /** Closes a session's windows, such as when it's deleted. */
    closeSession(sessionId: string) {
      for (const { label } of all().filter((one) => one.sessionId === sessionId)) {
        invoke("close_own_window", { label }).catch(report);
      }
    },
  };
});
