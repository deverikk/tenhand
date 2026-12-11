import { createRoot, createSignal, type Component } from "solid-js";
import { Registry } from "./registry";

export interface SidebarSection {
  id: string;
  title: string;
  component: Component;
}

export const sidebar = new Registry<SidebarSection>("sidebar section");

const SHOWN_KEY = "navarch.sidebarShown";

export const sidebarShown = createRoot(() => {
  const [shown, setShown] = createSignal(localStorage.getItem(SHOWN_KEY) !== "false");
  const set = (value: boolean) => {
    setShown(value);
    localStorage.setItem(SHOWN_KEY, String(value));
  };
  return { get: shown, set, toggle: () => set(!shown()) };
});
