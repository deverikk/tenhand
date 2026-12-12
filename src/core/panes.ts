import { createRoot, createSignal, type Component } from "solid-js";
import { Registry } from "./registry";

export interface PaneProps {
  params?: Record<string, unknown>;
}

export interface PaneType {
  id: string;
  title: string;
  component: Component<PaneProps>;
  hidesSidebar?: boolean;
}

export const panes = new Registry<PaneType>("pane");

export const activePane = createRoot(() => {
  const [id, setId] = createSignal("session");
  return { get: id, set: setId };
});
