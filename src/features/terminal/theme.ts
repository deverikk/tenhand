import type { ITheme } from "@xterm/xterm";

const LIGHT_ANSI = {
  black: "#1d1d1f",
  red: "#b3261e",
  green: "#2e7d32",
  yellow: "#8a6a3d",
  blue: "#2f5f9e",
  magenta: "#8e3f8f",
  cyan: "#1f7a7a",
  white: "#6e6e73",
  brightBlack: "#5e5e62",
  brightRed: "#d0392b",
  brightGreen: "#3d9a43",
  brightYellow: "#a6814b",
  brightBlue: "#3d73bd",
  brightMagenta: "#a5509f",
  brightCyan: "#2a9696",
  brightWhite: "#8e8e93",
};

const DARK_ANSI = {
  black: "#3a3a3c",
  red: "#f08a7e",
  green: "#8fd19e",
  yellow: "#c8a97a",
  blue: "#8ab4f8",
  magenta: "#d7a6e8",
  cyan: "#8bd6d6",
  white: "#d1d1d6",
  brightBlack: "#6e6e73",
  brightRed: "#ffa89d",
  brightGreen: "#a8e3b4",
  brightYellow: "#e0c393",
  brightBlue: "#a8c8ff",
  brightMagenta: "#e6bff3",
  brightCyan: "#a6e8e8",
  brightWhite: "#f5f5f7",
};

const token = (styles: CSSStyleDeclaration, name: string, fallback: string) =>
  styles.getPropertyValue(name).trim() || fallback;

const channels = (hex: string) => {
  const value = hex.replace("#", "");
  const full = value.length === 3 ? [...value].map((c) => c + c).join("") : value.slice(0, 6);
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16));
};

/** `amount` of `top` laid over `bottom`, as #rrggbb, since xterm's find highlights take no alpha. */
export function mix(top: string, bottom: string, amount: number) {
  const a = channels(top);
  const b = channels(bottom);
  return `#${a
    .map((value, i) =>
      Math.round(value * amount + b[i] * (1 - amount))
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}

export const isDark = () => document.documentElement.dataset.theme === "dark";

export function terminalTheme(): ITheme {
  const styles = getComputedStyle(document.documentElement);
  const background = token(styles, "--surface", "#ffffff");
  const focus = token(styles, "--focus", "#8a6a3d");
  const ansi = Object.entries(isDark() ? DARK_ANSI : LIGHT_ANSI);
  return {
    ...Object.fromEntries(ansi.map(([name, color]) => [name, token(styles, `--terminal-${name}`, color)])),
    background,
    foreground: token(styles, "--text", "#1d1d1f"),
    cursor: focus,
    cursorAccent: background,
    selectionBackground: mix(focus, background, 0.28),
  };
}

export function findColors() {
  const styles = getComputedStyle(document.documentElement);
  const background = token(styles, "--surface", "#ffffff");
  const focus = token(styles, "--focus", "#8a6a3d");
  return {
    matchBackground: mix(focus, background, 0.22),
    matchOverviewRuler: focus,
    activeMatchBackground: mix(focus, background, 0.55),
    activeMatchColorOverviewRuler: focus,
  };
}
