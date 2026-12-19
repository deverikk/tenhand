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
}

// The pane layout on screen; features open and close panes through it.
export const workspace = createRoot(() => {
  const [host, setHost] = createSignal<PaneHost | null>(null);
  const [open, setOpen] = createSignal<ReadonlySet<string>>(new Set());
  let pending: string[] = [];
  return {
    isOpen: (typeId: string) => open().has(typeId),
    open(typeId: string) {
      const shown = host();
      if (shown) shown.open(typeId);
      else pending.push(typeId);
    },
    close: (typeId: string) => host()?.close(typeId),
    attach(next: PaneHost) {
      setHost(() => next);
      for (const typeId of pending) next.open(typeId);
      pending = [];
      return () => setHost(null);
    },
    setOpen: (ids: Iterable<string>) => setOpen(new Set(ids)),
  };
});
