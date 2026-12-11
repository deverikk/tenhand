import type { Component } from "solid-js";
import { Registry } from "./registry";

export interface ActivityBarItem {
  id: string;
  title: string;
  icon: Component;
  placement?: "top" | "bottom";
  keybinding?: string;
  active?: () => boolean;
  badge?: () => string | null;
  run(): void;
}

export const activityBar = new Registry<ActivityBarItem>("activity bar item");
