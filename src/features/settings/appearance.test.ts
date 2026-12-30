import { describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/webview", () => ({ getCurrentWebview: () => ({ setZoom: async () => {} }) }));
vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });

const { DEFAULTS, parseAppearance, stepZoom } = await import("./appearance");

describe("parseAppearance", () => {
  it("uses the defaults when nothing is stored", () => {
    expect(parseAppearance(null)).toEqual(DEFAULTS);
  });

  it("keeps stored values it knows", () => {
    const ownTheme = { extension: "acme.midnight", id: "midnight", dark: true, variables: { "--text": "#e6eaf5" } };
    const stored = {
      theme: "dark",
      ownTheme,
      fileIcons: "acme.icons/quiet",
      zoom: 1.25,
      reduceMotion: true,
      codeFont: "Consolas",
    };
    expect(parseAppearance(JSON.stringify(stored))).toEqual(stored);
  });

  it("drops a theme with anything but colors in it", () => {
    for (const variables of [{ "--text": "url(x)" }, { color: "#ffffff" }, null]) {
      const ownTheme = { extension: "a", id: "b", dark: true, variables };
      expect(parseAppearance(JSON.stringify({ ownTheme })).ownTheme).toBeNull();
    }
  });

  it("replaces unknown or damaged values with defaults", () => {
    const stored = { theme: "sepia", zoom: 7, reduceMotion: "yes", codeFont: "Comic Sans" };
    expect(parseAppearance(JSON.stringify(stored))).toEqual(DEFAULTS);
    expect(parseAppearance("{not json")).toEqual(DEFAULTS);
    expect(parseAppearance("null")).toEqual(DEFAULTS);
  });
});

describe("stepZoom", () => {
  it("moves one level at a time", () => {
    expect(stepZoom(1, 1)).toBe(1.1);
    expect(stepZoom(1, -1)).toBe(0.9);
  });

  it("stops at the smallest and largest levels", () => {
    expect(stepZoom(0.67, -1)).toBe(0.67);
    expect(stepZoom(2, 1)).toBe(2);
  });

  it("steps from 100% when the zoom is not a known level", () => {
    expect(stepZoom(1.33, 1)).toBe(1.1);
  });
});
