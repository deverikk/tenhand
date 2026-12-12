import type { Component } from "solid-js";
import { Registry } from "./registry";

export interface Overlay {
  id: string;
  component: Component;
}

export const overlays = new Registry<Overlay>("overlay");
