import type { Component } from "solid-js";
import { Registry } from "./registry";

export interface TitleBarItem {
  id: string;
  component: Component;
}

export const titleBar = new Registry<TitleBarItem>("title bar item");
