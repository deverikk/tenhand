import { untrack } from "solid-js";
import { appearance } from "../settings/appearance";
import { isSameTheme, setOwnThemes, type OfferedTheme } from "../settings/ownThemes";
import { themeVariables } from "./colors";
import { nameOf, type Extension } from "./extensions";
import { extensionStore as store } from "./extensionStore";

export const themesOf = (extensions: Extension[]): OfferedTheme[] =>
  extensions
    .filter(({ enabled, problem }) => enabled && !problem)
    .flatMap((extension) =>
      (extension.manifest?.adds.themes ?? []).map(({ id, title, base, colors }) => ({
        title,
        from: nameOf(extension),
        theme: { extension: extension.id, id, dark: base === "dark", variables: themeVariables(colors) },
      })),
    );

/** Offers the themes there are, and keeps the chosen one up to date with its extension. */
export function syncThemes() {
  const extensions = store.all();
  if (!store.loaded() || store.error()) return;
  const offered = themesOf(extensions);
  setOwnThemes(offered);
  untrack(() => {
    const chosen = appearance.value().ownTheme;
    if (!chosen) return;
    const now = offered.find(({ theme }) => isSameTheme(theme, chosen))?.theme;
    // While its author is halfway through a change, the last colors that worked stay.
    if (!now && store.get(chosen.extension)?.problem) return;
    if (JSON.stringify(now) !== JSON.stringify(chosen)) appearance.update({ ownTheme: now ?? null });
  });
}
