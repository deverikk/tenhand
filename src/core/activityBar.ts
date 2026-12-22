import type { Component } from "solid-js";
import { createRoot, createSignal } from "solid-js";
import { Registry } from "./registry";

export interface ActivityBarPopupProps {
  anchor: HTMLElement;
  onClose(refocus: boolean): void;
}

export interface ActivityBarItem {
  id: string;
  title: string;
  icon: Component;
  placement?: "top" | "bottom";
  // Lower comes first within its placement; items without one keep the order they registered in.
  order?: number;
  command?: string;
  visible?: () => boolean;
  active?: () => boolean;
  badge?: () => string | null;
  // Added to the hover tooltip after the title.
  hint?: () => string | null;
  run?(): void;
  popup?: Component<ActivityBarPopupProps>;
}

const [asked, setAsked] = createRoot(() => createSignal<{ id: string } | null>(null));

export const askedPopup = asked;
export const openActivityBarPopup = (id: string) => void setAsked({ id });

export const activityBar = new Registry<ActivityBarItem>("activity bar item");
