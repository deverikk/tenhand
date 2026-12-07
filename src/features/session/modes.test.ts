import { describe, expect, it } from "vitest";
import { isSessionMode, MODE_OPTIONS, modeLabel } from "./modes";

describe("modes", () => {
  it("offers the four modes the sidecar accepts, in order", () => {
    expect(MODE_OPTIONS.map((option) => option.mode)).toEqual(["default", "acceptEdits", "plan", "auto"]);
    expect(isSessionMode("plan")).toBe(true);
    expect(isSessionMode("bypassPermissions")).toBe(false);
  });

  it("names modes set elsewhere, such as in Claude Code's settings", () => {
    expect(modeLabel("acceptEdits")).toBe("Accept edits");
    expect(modeLabel("auto")).toBe("Auto mode");
    expect(modeLabel("bypassPermissions")).toBe("Bypass permissions");
  });
});
