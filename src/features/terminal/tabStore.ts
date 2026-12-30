import { createRoot, createSignal } from "solid-js";
import { addTab, changeTab, closeTab, moveTab, NO_TABS, parseTabs, type SessionTabs, type TerminalTab } from "./tabs";

const KEY = "tenhand.terminalTabs";

export const terminalTabs = createRoot(() => {
  const saved = parseTabs(localStorage.getItem(KEY));
  const [all, setAll] = createSignal(saved);
  const fromBefore = new Set(Object.values(saved).flatMap(({ tabs }) => tabs.map((tab) => tab.id)));

  const save = (next: ReturnType<typeof all>) => {
    setAll(next);
    localStorage.setItem(KEY, JSON.stringify(next));
  };
  const of = (sessionId: string) => all()[sessionId] ?? NO_TABS;
  const update = (sessionId: string, change: (state: SessionTabs) => SessionTabs) => {
    const { [sessionId]: current = NO_TABS, ...others } = all();
    const next = change(current);
    save(next.tabs.length ? { ...others, [sessionId]: next } : others);
  };

  // Tabs opened, renamed or closed in another window.
  addEventListener("storage", (e) => e.key === KEY && setAll(parseTabs(e.newValue)));

  return {
    of,
    /** Opened by an earlier run of Tenhand, so what ran in it is gone. */
    fromBefore: (id: string) => fromBefore.has(id),
    add(sessionId: string, tab: Pick<TerminalTab, "shell" | "cwd"> & Partial<TerminalTab>, background = false) {
      const added = { name: null, command: null, ...tab, id: crypto.randomUUID() };
      update(sessionId, (state) => addTab(state, added, background));
      return added;
    },
    show: (sessionId: string, id: string) => update(sessionId, (state) => ({ ...state, active: id })),
    change: (sessionId: string, id: string, patch: Partial<TerminalTab>) =>
      update(sessionId, (state) => changeTab(state, id, patch)),
    move: (sessionId: string, id: string, index: number) => update(sessionId, (state) => moveTab(state, id, index)),
    close: (sessionId: string, id: string) => update(sessionId, (state) => closeTab(state, id)),
    /** Forgets the tabs an earlier run left for sessions that are gone. */
    prune(sessionIds: string[]) {
      const kept = new Set(sessionIds);
      const entries = Object.entries(all());
      save(Object.fromEntries(entries.filter(([id, { tabs }]) => kept.has(id) || !fromBefore.has(tabs[0].id))));
    },
  };
});
