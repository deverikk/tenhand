import { describe, expect, it } from "vitest";
import { themeVariables } from "./colors";

const needed = { background: "#0f1424", surface: "#171e33", text: "#eef", mutedText: "#9aa5c0", accent: "#8fb4ff" };

describe("themeVariables", () => {
  it("fills in what a theme leaves out from the colors it has", () => {
    const variables = themeVariables(needed);
    expect(variables).toMatchObject({ "--chrome": "#0f1424", "--text": "#eeeeff", "--primary": "#eeeeff" });
    expect(Object.values(variables).every((color) => /^#[0-9a-f]{6}$/.test(color))).toBe(true);
    expect(variables).not.toHaveProperty("--added");
    expect(variables).not.toHaveProperty("--terminal-red");
  });

  it("sets the colors of code and the terminal", () => {
    const variables = themeVariables({ ...needed, syntaxString: "#a8d8a0", terminalBrightRed: "#ff8080" });
    expect(variables).toMatchObject({ "--syn-string": "#a8d8a0", "--terminal-brightRed": "#ff8080" });
  });
});
