import type { Component } from "solid-js";
import { Registry } from "./registry";

// Floats above the panes, such as in-app toasts.
export interface Overlay {
  id: string;
  component: Component;
}

export const overlays = new Registry<Overlay>("overlay");
