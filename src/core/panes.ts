import { createRoot, createSignal, type Component } from "solid-js";
import { Registry } from "./registry";

export type PanePlace = "center" | "right" | "bottom";

export interface PaneProps {
  params?: Record<string, unknown>;
  setTitle(title: string): void;
}

export interface PaneType {
  id: string;
  title: string;
  icon: Component;
  component: Component<PaneProps>;
  place?: PanePlace;
  closable?: boolean;
  /** Can be moved into a window of its own. */
  movable?: boolean;
  // Part of the layout a project starts with.
  opensByDefault?: boolean;
  staysLoaded?: boolean;
  /** At the far end of the tab strip this pane is in. */
  stripEnd?: Component;
}

export const panes = new Registry<PaneType>("pane");

/** Keeps the place of panes whose type is gone for now, and says why in it. */
export interface PaneKeeper {
  keeps(typeId: string): boolean;
  component: Component<{ typeId: string }>;
}

export const [paneKeeper, setPaneKeeper] = createRoot(() => createSignal<PaneKeeper | null>(null));

// Where to open a pane that isn't open yet, in place of its usual spot.
export interface PaneSpot {
  below?: string;
  // Opens as another tab in this pane's group.
  tabWith?: string;
}

export interface PaneHost {
  open(typeId: string, spot?: PaneSpot): void;
  close(typeId: string): void;
  reset(): void;
}

const LAYOUT_PREFIX = "tenhand.layout:";

export function loadLayout(scope: string): unknown {
  try {
    const raw = localStorage.getItem(LAYOUT_PREFIX + scope);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function saveLayout(scope: string, layout: unknown) {
  localStorage.setItem(LAYOUT_PREFIX + scope, JSON.stringify(layout));
}

export function forgetLayout(scope: string) {
  localStorage.removeItem(LAYOUT_PREFIX + scope);
}

const SIZES_PREFIX = "tenhand.paneSizes:";

/** The last height of each bottom pane and width of each right pane, so a reopened pane keeps it. */
export function loadPaneSizes(scope: string): Record<string, number> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(SIZES_PREFIX + scope) ?? "{}");
    if (!parsed || typeof parsed !== "object") return {};
    return Object.fromEntries(
      Object.entries(parsed).filter((entry): entry is [string, number] => typeof entry[1] === "number" && entry[1] > 0),
    );
  } catch {
    return {};
  }
}

export function savePaneSizes(scope: string, sizes: Record<string, number>) {
  localStorage.setItem(SIZES_PREFIX + scope, JSON.stringify(sizes));
}

// The pane layout on screen; features open and close panes through it.
export const workspace = createRoot(() => {
  const [host, setHost] = createSignal<PaneHost | null>(null);
  const [open, setOpen] = createSignal<ReadonlySet<string>>(new Set());
  const [onScreen, setOnScreen] = createSignal<ReadonlySet<string>>(new Set());
  // Which saved layout is on screen; the session feature keys it by project.
  const [scope, setScope] = createSignal("");
  const [showing, setShowing] = createSignal<string | null>(null);
  let pending: [string, PaneSpot | undefined][] = [];
  return {
    isOpen: (typeId: string) => open().has(typeId),
    openCount: () => open().size,
    /** Open, and not behind another tab. */
    isOnScreen: (typeId: string) => onScreen().has(typeId),
    open(typeId: string, spot?: PaneSpot) {
      const shown = host();
      if (shown) shown.open(typeId, spot);
      else pending.push([typeId, spot]);
    },
    close: (typeId: string) => host()?.close(typeId),
    reset: () => host()?.reset(),
    scope,
    setScope: (next: string) => setScope(next),
    /** What the panes beside the chat are showing, named only when that could be unclear. */
    showing,
    setShowing: (next: string | null) => void setShowing(next),
    attach(next: PaneHost) {
      setHost(() => next);
      for (const [typeId, spot] of pending) next.open(typeId, spot);
      pending = [];
      return () => setHost(null);
    },
    setOpen: (ids: Iterable<string>) => setOpen(new Set(ids)),
    setOnScreen: (ids: Iterable<string>) => setOnScreen(new Set(ids)),
  };
});
