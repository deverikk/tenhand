import { createRoot, createSignal, type Component } from "solid-js";
import { Registry } from "./registry";

export interface SettingsSectionProps {
  query: string;
}

export interface SettingsSection {
  id: string;
  title: string;
  icon: Component;
  order: number;
  description?: string;
  // Words beyond the visible labels that should find this section in search.
  keywords?: string[];
  component: Component<SettingsSectionProps>;
}

export const settingsSections = new Registry<SettingsSection>("settings section");

// `parse` turns a missing or damaged stored value into usable settings.
export function storedSettings<T extends object>(key: string, parse: (raw: string | null) => T) {
  return createRoot(() => {
    const [value, setValue] = createSignal(parse(localStorage.getItem(key)));
    const update = (patch: Partial<T>) => {
      const next = { ...value(), ...patch };
      setValue(() => next);
      localStorage.setItem(key, JSON.stringify(next));
    };
    return { value, update };
  });
}
