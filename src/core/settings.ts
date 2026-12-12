import type { Component } from "solid-js";
import { Registry } from "./registry";

export interface SettingsSectionProps {
  query: string;
}

export interface SettingsSection {
  id: string;
  title: string;
  icon: Component;
  order: number;
  // Words beyond the visible labels that should find this section in search.
  description?: string;
  keywords?: string[];
  component: Component<SettingsSectionProps>;
}

export const settingsSections = new Registry<SettingsSection>("settings section");
