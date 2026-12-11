import type { Component } from "solid-js";
import { Registry } from "./registry";

export interface RailItem {
  id: string;
  title: string;
  icon: Component;
  placement?: "top" | "bottom";
  keybinding?: string;
  active?: () => boolean;
  badge?: () => string | null;
  run(): void;
}

export const rail = new Registry<RailItem>("rail item");
