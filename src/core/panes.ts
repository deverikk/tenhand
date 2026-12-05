import type { Component } from "solid-js";
import { Registry } from "./registry";

export interface PaneProps {
  params?: Record<string, unknown>;
}

export interface PaneType {
  id: string;
  title: string;
  component: Component<PaneProps>;
}

export const panes = new Registry<PaneType>("pane");
