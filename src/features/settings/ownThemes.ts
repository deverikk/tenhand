import { createRoot, createSignal } from "solid-js";
import { appearance, type OwnTheme } from "./appearance";

export interface OfferedTheme {
  title: string;
  /** The extension it comes from. */
  from: string;
  theme: OwnTheme;
}

export const [ownThemes, setOwnThemes] = createRoot(() => createSignal<OfferedTheme[]>([]));

export const isSameTheme = (a: OwnTheme, b: OwnTheme) => a.extension === b.extension && a.id === b.id;

export const isOwnTheme = ({ theme }: OfferedTheme) => {
  const { ownTheme } = appearance.value();
  return !!ownTheme && isSameTheme(ownTheme, theme);
};
