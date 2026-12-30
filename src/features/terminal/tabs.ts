export interface TerminalTab {
  id: string;
  shell: string;
  cwd: string | null;
  /** The name you gave it; until then it goes by what runs in it. */
  name: string | null;
  command: string | null;
}

export interface SessionTabs {
  tabs: TerminalTab[];
  active: string | null;
}

export type SavedTabs = Record<string, SessionTabs>;

export const MAX_TABS = 8;
const NAME_WORDS = 4;
const NAME_LENGTH = 40;

export const NO_TABS: SessionTabs = { tabs: [], active: null };

/** In the background, the tab on screen stays there. */
export const addTab = ({ tabs, active }: SessionTabs, tab: TerminalTab, background = false): SessionTabs => ({
  tabs: [...tabs, tab],
  active: (background && active) || tab.id,
});

/** Closing the tab on screen shows the one after it, or the one before it at the end. */
export function closeTab({ tabs, active }: SessionTabs, id: string): SessionTabs {
  const index = tabs.findIndex((tab) => tab.id === id);
  if (index < 0) return { tabs, active };
  const left = tabs.filter((tab) => tab.id !== id);
  return { tabs: left, active: active === id ? (left[Math.min(index, left.length - 1)]?.id ?? null) : active };
}

export const changeTab = (state: SessionTabs, id: string, patch: Partial<TerminalTab>): SessionTabs => ({
  ...state,
  tabs: state.tabs.map((tab) => (tab.id === id ? { ...tab, ...patch } : tab)),
});

/** Puts a tab at `index` among the others. */
export function moveTab(state: SessionTabs, id: string, index: number): SessionTabs {
  const moved = state.tabs.find((tab) => tab.id === id);
  if (!moved) return state;
  const others = state.tabs.filter((tab) => tab.id !== id);
  const at = Math.max(0, Math.min(index, others.length));
  return { ...state, tabs: [...others.slice(0, at), moved, ...others.slice(at)] };
}

/**
 * A short name for a typed command: its first plain words. Options, quoted text and variables stay
 * out, as they make long names and may hold a password.
 */
export function commandName(line: string): string | null {
  const words: string[] = [];
  for (const word of line.trim().split(/\s+/)) {
    if (!word || words.length === NAME_WORDS || /^-|["'`=$;|&<>(){}@]|:\/\//.test(word)) break;
    words.push(word);
  }
  return words.length ? words.join(" ").slice(0, NAME_LENGTH) : null;
}

export const programName = (file: string) => file.replace(/\.(exe|com)$/i, "");

const text = (value: unknown): string | null => (typeof value === "string" && value ? value : null);

function parseTab(value: unknown): TerminalTab | null {
  const saved = (value ?? {}) as Record<string, unknown>;
  const id = text(saved.id);
  const shell = text(saved.shell);
  if (!id || !shell) return null;
  return { id, shell, cwd: text(saved.cwd), name: text(saved.name), command: text(saved.command) };
}

export function parseTabs(raw: string | null): SavedTabs {
  let saved: unknown;
  try {
    saved = JSON.parse(raw ?? "{}");
  } catch {
    // A damaged value starts without tabs.
  }
  if (typeof saved !== "object" || !saved || Array.isArray(saved)) return {};
  const sessions: SavedTabs = {};
  for (const [sessionId, value] of Object.entries(saved)) {
    const { tabs, active } = (value ?? {}) as Record<string, unknown>;
    if (!Array.isArray(tabs)) continue;
    const kept = tabs.map(parseTab).filter((tab) => tab !== null);
    if (!kept.length) continue;
    sessions[sessionId] = {
      tabs: kept.slice(0, MAX_TABS),
      active: kept.some((tab) => tab.id === active) ? (active as string) : kept[0].id,
    };
  }
  return sessions;
}
