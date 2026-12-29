import { expect, it, vi } from "vitest";

vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const { nameTaken, resolveStyle, styleLabel, stylesOf } = await import("./outputStyles");
type Style = import("./outputStyles").OutputStyle;

const style = (name: string, origin: Style["origin"], plugin: string | null = null): Style => ({
  name,
  origin,
  plugin,
  description: null,
  path: `${name}.md`,
});
const styles = {
  added: [
    style("Plain", "yours"),
    style("kit:Reviewer", "plugin", "kit"),
    style("Release notes", "project"),
    style("Plain", "project"),
    style("Concise", "yours"),
  ],
  usual: "Plain",
};

it("lists Claude Code's own first, then the project's, yours and plugins', each name once", () => {
  const names = stylesOf(styles).map(({ name, origin }) => `${origin} ${name}`);
  expect(names.slice(5)).toEqual(["project Plain", "project Release notes", "plugin kit:Reviewer"]);
  expect(names[2]).toBe("builtIn Concise");
});

it("follows Claude Code's own setting until something is chosen", () => {
  expect(resolveStyle(null, styles)).toEqual({ name: "Plain", gone: null });
  expect(resolveStyle("default", styles)).toEqual({ name: "default", gone: null });
  expect(resolveStyle(null, { added: [], usual: null })).toEqual({ name: "default", gone: null });
});

it("uses the default while a chosen style is gone, but not before the styles are known", () => {
  expect(resolveStyle("Old", styles)).toEqual({ name: "default", gone: "Old" });
  expect(resolveStyle("Old", undefined)).toEqual({ name: "Old", gone: null });
});

it("shows a plugin's style without the plugin, and knows a taken name", () => {
  expect(styleLabel("kit:Reviewer")).toBe("Reviewer");
  expect(styleLabel("Say it: short")).toBe("Say it: short");
  expect(nameTaken(" concise ", styles)?.name).toBe("Concise");
  expect(nameTaken("New", styles)).toBeUndefined();
});
