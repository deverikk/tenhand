import type { Component } from "solid-js";
import { Registry } from "./registry";

export type PanePlace = "center" | "right" | "bottom";

export interface PaneProps {
  params?: Record<string, unknown>;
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
