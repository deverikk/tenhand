import type { Component } from "solid-js";
import { Registry } from "./registry";

/** Runs across the top of the window, above whatever is open. */
export interface WindowStrip {
  id: string;
  component: Component;
}

export const strips = new Registry<WindowStrip>("strip");
