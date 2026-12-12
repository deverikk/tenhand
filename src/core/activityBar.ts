import type { Component } from "solid-js";
import { Registry } from "./registry";

export interface ActivityBarPopupProps {
  anchor: HTMLElement;
  onClose(refocus: boolean): void;
}

// An item either runs on click or opens a popup beside the bar.
export interface ActivityBarItem {
  id: string;
  title: string;
  icon: Component;
  placement?: "top" | "bottom";
  // Lower comes first within its placement; items without one keep the order they registered in.
  order?: number;
  keybinding?: string;
  visible?: () => boolean;
  active?: () => boolean;
  badge?: () => string | null;
  // Added to the hover tooltip after the title.
  hint?: () => string | null;
  run?(): void;
  popup?: Component<ActivityBarPopupProps>;
}

export const activityBar = new Registry<ActivityBarItem>("activity bar item");
