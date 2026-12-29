/** What an extension's page gets of Tenhand's look, by the name it has there. */
const VARIABLES: Record<string, string> = {
  "--th-surface": "--surface",
  "--th-surface-sunk": "--surface-sunk",
  "--th-text": "--text",
  "--th-text-2": "--text-2",
  "--th-line": "--line",
  "--th-line-strong": "--line-strong",
  "--th-hover": "--hover",
  "--th-selected": "--sel",
  "--th-primary": "--primary",
  "--th-on-primary": "--on-primary",
  "--th-focus": "--focus",
  "--th-danger": "--danger",
  "--th-added": "--added",
  "--th-radius-sm": "--radius-sm",
  "--th-radius-md": "--radius-md",
  "--th-font-ui": "--font-sans",
  "--th-font-mono": "--font-mono",
};

export interface Theme {
  dark: boolean;
  variables: Record<string, string>;
}

export function themeNow(): Theme {
  const root = document.documentElement;
  const style = getComputedStyle(root);
  return {
    dark: root.dataset.theme === "dark",
    variables: Object.fromEntries(
      Object.entries(VARIABLES).map(([theirs, ours]) => [theirs, style.getPropertyValue(ours).trim()]),
    ),
  };
}

export function onTheme(changed: (theme: Theme) => void) {
  const observer = new MutationObserver(() => changed(themeNow()));
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "style"] });
  return () => observer.disconnect();
}
