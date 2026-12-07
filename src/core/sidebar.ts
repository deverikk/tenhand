import type { Component } from "solid-js";
import { Registry } from "./registry";

export interface SidebarSection {
  id: string;
  title: string;
  component: Component;
}

export const sidebar = new Registry<SidebarSection>("sidebar section");
