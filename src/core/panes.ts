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
  // Part of the layout a project starts with.
  opensByDefault?: boolean;
}

export const panes = new Registry<PaneType>("pane");

export interface PaneHost {
  open(typeId: string): void;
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

// The pane layout on screen; features open and close panes through it.
export const workspace = createRoot(() => {
  const [host, setHost] = createSignal<PaneHost | null>(null);
  const [open, setOpen] = createSignal<ReadonlySet<string>>(new Set());
  // Which saved layout is on screen; the session feature keys it by project.
  const [scope, setScope] = createSignal("");
  let pending: string[] = [];
  return {
    isOpen: (typeId: string) => open().has(typeId),
    open(typeId: string) {
      const shown = host();
      if (shown) shown.open(typeId);
      else pending.push(typeId);
    },
    close: (typeId: string) => host()?.close(typeId),
    reset: () => host()?.reset(),
    scope,
    setScope: (next: string) => setScope(next),
    attach(next: PaneHost) {
      setHost(() => next);
      for (const typeId of pending) next.open(typeId);
      pending = [];
      return () => setHost(null);
    },
    setOpen: (ids: Iterable<string>) => setOpen(new Set(ids)),
  };
});
