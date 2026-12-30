import { getCurrentWebview } from "@tauri-apps/api/webview";
import { createEffect, createRoot, createSignal, onCleanup } from "solid-js";
import { storedSettings } from "../../core";

export type Theme = "light" | "dark" | "system";

export const THEMES: Theme[] = ["light", "dark", "system"];
export const THEME_LABELS: Record<Theme, string> = { light: "Light", dark: "Dark", system: "System" };
export const ZOOM_LEVELS = [0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2];
export const CODE_FONTS = ["Cascadia Mono", "Cascadia Code", "Consolas", "Courier New"];

const KEY = "tenhand.appearance";
const COLOR = /^#[0-9a-f]{6}$/i;

/** A theme from an extension, kept whole so that it is there before the first paint. */
export interface OwnTheme {
  extension: string;
  id: string;
  dark: boolean;
  variables: Record<string, string>;
}

export interface Appearance {
  theme: Theme;
  /** Wins over `theme`, which is there again once it goes. */
  ownTheme: OwnTheme | null;
  /** The set of an extension, or null for Tenhand's own. */
  fileIcons: string | null;
  zoom: number;
  reduceMotion: boolean;
  codeFont: string;
}

export const DEFAULTS: Appearance = {
  theme: "system",
  ownTheme: null,
  fileIcons: null,
  zoom: 1,
  reduceMotion: false,
  codeFont: "Cascadia Mono",
};

function parseOwnTheme(stored: Partial<OwnTheme> | null | undefined): OwnTheme | null {
  const { extension, id, dark, variables } = stored ?? {};
  if (typeof extension !== "string" || typeof id !== "string" || !variables) return null;
  const fine = Object.entries(variables).every(([name, color]) => /^--[\w-]+$/.test(name) && COLOR.test(color));
  return fine ? { extension, id, dark: dark === true, variables } : null;
}

export function parseAppearance(raw: string | null): Appearance {
  let stored: Partial<Appearance> = {};
  try {
    stored = JSON.parse(raw ?? "{}") ?? {};
  } catch {
    // A damaged value falls back to the defaults.
  }
  return {
    theme: THEMES.includes(stored.theme as Theme) ? (stored.theme as Theme) : DEFAULTS.theme,
    ownTheme: parseOwnTheme(stored.ownTheme),
    fileIcons: typeof stored.fileIcons === "string" ? stored.fileIcons : DEFAULTS.fileIcons,
    zoom: ZOOM_LEVELS.includes(stored.zoom as number) ? (stored.zoom as number) : DEFAULTS.zoom,
    reduceMotion: typeof stored.reduceMotion === "boolean" ? stored.reduceMotion : DEFAULTS.reduceMotion,
    codeFont: CODE_FONTS.includes(stored.codeFont as string) ? (stored.codeFont as string) : DEFAULTS.codeFont,
  };
}

const mediaSignal = (query: string) => {
  const media = matchMedia(query);
  const [matches, setMatches] = createSignal(media.matches);
  const sync = () => setMatches(media.matches);
  media.addEventListener("change", sync);
  onCleanup(() => media.removeEventListener("change", sync));
  return matches;
};

export function stepZoom(zoom: number, direction: 1 | -1) {
  const index = ZOOM_LEVELS.indexOf(zoom);
  const from = index === -1 ? ZOOM_LEVELS.indexOf(DEFAULTS.zoom) : index;
  return ZOOM_LEVELS[Math.min(ZOOM_LEVELS.length - 1, Math.max(0, from + direction))];
}

export const appearance = (() => {
  const { value, update } = storedSettings(KEY, parseAppearance);
  const zoomBy = (direction: 1 | -1) => update({ zoom: stepZoom(value().zoom, direction) });
  return { value, update, zoomIn: () => zoomBy(1), zoomOut: () => zoomBy(-1), resetZoom: () => update({ zoom: 1 }) };
})();

const WHEEL_STEP = 50;

const zoomKey = (e: KeyboardEvent): 1 | 0 | null => {
  if (!e.ctrlKey || e.altKey || e.metaKey) return null;
  if (e.key === "+") return 1;
  if (e.key === "0") return 0;
  return null;
};

export function zoomShortcuts() {
  const onKey = (e: KeyboardEvent) => {
    const step = zoomKey(e);
    if (step === null) return;
    e.preventDefault();
    if (step === 0) appearance.resetZoom();
    else appearance.zoomIn();
  };

  // A wheel notch is about 100; touchpads send many small deltas, so they add up to a step.
  let wheel = 0;
  const onWheel = (e: WheelEvent) => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    wheel += e.deltaY;
    if (Math.abs(wheel) < WHEEL_STEP) return;
    if (wheel < 0) appearance.zoomIn();
    else appearance.zoomOut();
    wheel = 0;
  };

  addEventListener("keydown", onKey);
  addEventListener("wheel", onWheel, { passive: false });
  return () => {
    removeEventListener("keydown", onKey);
    removeEventListener("wheel", onWheel);
  };
}

// Applied before the first paint, so a stored dark theme never flashes light.
export function applyAppearance() {
  return createRoot((dispose) => {
    const root = document.documentElement;
    const systemDark = mediaSignal("(prefers-color-scheme: dark)");
    const systemReduce = mediaSignal("(prefers-reduced-motion: reduce)");

    createEffect(() => {
      const { theme, ownTheme } = appearance.value();
      const names = Object.keys(ownTheme?.variables ?? {});
      for (const name of names) root.style.setProperty(name, ownTheme!.variables[name]);
      onCleanup(() => names.forEach((name) => root.style.removeProperty(name)));
      // Set even when it stays the same, since that is what tells terminals and frames to look again.
      root.dataset.theme = ownTheme
        ? ownTheme.dark
          ? "dark"
          : "light"
        : theme === "system"
          ? systemDark()
            ? "dark"
            : "light"
          : theme;
    });
    createEffect(() => {
      root.dataset.motion = appearance.value().reduceMotion || systemReduce() ? "reduce" : "full";
    });
    createEffect(() => {
      root.style.setProperty("--font-mono", `"${appearance.value().codeFont}", Consolas, monospace`);
    });
    createEffect(() => {
      const zoom = appearance.value().zoom;
      Promise.resolve()
        .then(() => getCurrentWebview().setZoom(zoom))
        .catch((error) => console.error("[settings] could not set the zoom", error));
    });
    return dispose;
  });
}
